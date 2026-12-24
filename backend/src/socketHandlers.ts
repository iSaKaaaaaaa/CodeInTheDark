import mongoose from "mongoose";
import { setSessionIo, registerSocket, unregisterSocket } from "./sessionManager";
import { Server, Socket } from "socket.io";
import { ChatLogEntry } from "./types";
import {
  addUserToRoom, removeUserFromRoom, getUser,
  hasRoom, getPlayerNamesInRoom, isRoomEmpty, getRoomUsers,
  createRoomMeta, getRoomMeta, setRoomPublic, setRoomStarted, isRoomFull,
  isRoomHost, updateRoomSettings, setHostProgression, togglePrepReady,
  clearPrepReady, getRoomStatePayload, resetMatchEnded, tryClaimMatchEnd,
  getOrderedRoomUsers, setStagePrepOpen, setInStageSelect,
  initLiveMatchSnapshot, updateLiveMatchSnapshot, addDisconnectedSlot,
  findDisconnectedSlot, removeDisconnectedSlot, detachSocketOnly,
  setRoomHostSocket, destroyRoomCompletely
} from "./roomManager";
import {
  initChatLog, addChatEntry, saveChatLog, deleteChatLog, addRunAttempt, reinitChatLog, getRunAttemptCount, getChatHistory
} from "./chatLog";
import {
  generateMapForStage, GeneratedMap, formatBoardCoord
} from "./utils/mapGenerator";
import {
  getStageById, isStageUnlockedForHost, getInitialSelectedStageId, RoomSettings, SwapMode
} from "./config/stages";
import { User } from "./models/User";

const roomMaps = new Map<string, GeneratedMap>();

const VALID_SWAP_MODES: SwapMode[] = ["auto", "custom", "role_focus", "fixed"];

/**
 * ดึงข้อมูลความก้าวหน้าและสิทธิ์ Admin จาก authenticatedUserId ที่ผ่านการยืนยันแล้วเท่านั้น
 * หากไม่มี authenticatedUserId ที่ถูกต้องจะคืนค่าเริ่มต้น (ไม่มีสิทธิ์ Admin และไม่มีด่านที่ผ่าน)
 */
async function lookupAuthenticatedUser(
  authenticatedUserId: string | undefined
): Promise<{ coins: number; clearedStages: string[]; isAdmin: boolean }> {
  if (!authenticatedUserId || !mongoose.Types.ObjectId.isValid(authenticatedUserId)) {
    return { coins: 0, clearedStages: [], isAdmin: false };
  }
  try {
    const dbUser = await User.findById(authenticatedUserId)
      .select("coins clearedStages isAdmin")
      .lean();
    if (dbUser) {
      return {
        coins: typeof dbUser.coins === "number" ? dbUser.coins : 0,
        clearedStages: Array.isArray(dbUser.clearedStages) ? dbUser.clearedStages : [],
        isAdmin: !!dbUser.isAdmin,
      };
    }
  } catch (err) {
    console.warn("Authenticated user lookup failed:", err);
  }
  return { coins: 0, clearedStages: [], isAdmin: false };
}

const REJOIN_GRACE_MS = 15000;

/**
 * ทำลายห้องและแจ้งเตือนผู้เล่นที่เหลือเมื่อห้องไม่สามารถเล่นต่อได้
 */
function destroyRoomAndNotify(io: Server, roomCode: string, reason = "Your partner has disconnected.") {
  const remainingUsers = getRoomUsers(roomCode);
  if (remainingUsers && remainingUsers.size > 0) {
    io.to(roomCode).emit("room_destroyed", { reason });
    for (const remainingSocketId of Array.from(remainingUsers)) {
      const s = io.sockets.sockets.get(remainingSocketId);
      if (s) s.leave(roomCode);
    }
  }
  destroyRoomCompletely(roomCode);
  deleteChatLog(roomCode);
  roomMaps.delete(roomCode);
}

/**
 * ล้างสถานะการอยู่ในห้องเดิมของ Socket ก่อนเข้าห้องใหม่หรือเมื่อออกอย่างตั้งใจ
 */
function cleanupSocketRoomMembership(
  io: Server,
  socket: Socket,
  reason = "Your partner has disconnected."
) {
  const user = getUser(socket.id);
  if (!user) return;

  const { roomCode } = user;
  socket.leave(roomCode);
  removeUserFromRoom(socket.id);

  if (isRoomEmpty(roomCode)) {
    const meta = getRoomMeta(roomCode);
    if (!meta || meta.disconnectedSlots.size === 0) {
      deleteChatLog(roomCode);
      roomMaps.delete(roomCode);
      return;
    }
  }

  destroyRoomAndNotify(io, roomCode, reason);
}

/**
 * จัดการเมื่อ Socket หลุดโดยไม่ได้กดออก (เช่น กด F5 หรือเน็ตหลุดชั่วคราว):
 * เก็บสถานะห้อง/ด่าน/เวลาไว้ 15 วินาทีเพื่อให้ผู้เล่น Rejoin กลับด่านเดิมหรือหน้าเตรียมสเตจได้
 */
function handleUnexpectedDisconnect(io: Server, socket: Socket) {
  const user = getUser(socket.id);
  if (!user) return;

  const { roomCode } = user;
  const meta = getRoomMeta(roomCode);
  const wasHost = isRoomHost(roomCode, socket.id);

  // หากอยู่เพียงคนเดียวใน Lobby ยังไม่เข้าเลือกด่านและไม่เริ่มเกม ปิดห้องทันทีได้เลย
  const totalPresence = (getRoomUsers(roomCode)?.size ?? 0) + (meta?.disconnectedSlots.size ?? 0);
  if (!meta || (totalPresence <= 1 && !meta.started && !meta.inStageSelect && !meta.stagePrepOpen)) {
    cleanupSocketRoomMembership(io, socket);
    return;
  }

  socket.leave(roomCode);
  detachSocketOnly(socket.id);

  const slotKey = user.authenticatedUserId || `name:${user.username}`;
  const timer = setTimeout(() => {
    const currentMeta = getRoomMeta(roomCode);
    if (!currentMeta) return;
    currentMeta.disconnectedSlots.delete(slotKey);
    destroyRoomAndNotify(io, roomCode, "Your partner has disconnected.");
  }, REJOIN_GRACE_MS);

  addDisconnectedSlot(roomCode, {
    key: slotKey,
    isHost: wasHost,
    username: user.username,
    authUserId: user.authenticatedUserId,
    role: user.role,
    timer,
  });

  if (!isRoomEmpty(roomCode)) {
    io.to(roomCode).emit("partner_reconnecting", {
      username: user.username,
      timeoutSec: Math.round(REJOIN_GRACE_MS / 1000),
    });
  }
}

export function registerSocketHandlers(io: Server) {
  setSessionIo(io);

  io.on("connection", (socket: Socket) => {
    console.log("User connected:", socket.id);

    const rawUserId = socket.handshake.auth?.userId;
    const rawSessionId = socket.handshake.auth?.sessionId;

    if (
      typeof rawUserId === "string" &&
      rawUserId.length > 0 &&
      typeof rawSessionId === "string" &&
      rawSessionId.length > 0
    ) {
      const allowed = registerSocket(rawUserId, rawSessionId, socket.id);
      if (!allowed) {
        socket.emit("force_logout", { reason: "This account was signed in on another device." });
        socket.disconnect(true);
        return;
      }
      socket.data.authenticatedUserId = rawUserId;
    }

    socket.on("explicit_leave_room", (ack?: () => void) => {
      socket.data.explicitLeave = true;
      cleanupSocketRoomMembership(io, socket, "Your partner has left the room.");
      if (typeof ack === "function") ack();
      socket.disconnect(true);
    });

    // จัดการคำขอเข้าร่วมห้อง, สร้างห้องใหม่, หรือ Rejoin ห้องเดิมหลัง F5
    socket.on("join_room", ({ roomCode, role, username, isReconnect }: { roomCode: string; role: string; username: string; isReconnect?: boolean }) => {
      const trimmedUsername = typeof username === "string" ? username.trim() : "";
      if (!roomCode || typeof roomCode !== "string" || !trimmedUsername || trimmedUsername.toUpperCase() === "[SYSTEM]") {
        socket.emit("join_error", "Invalid room code or username.");
        return;
      }

      // ล้างห้องเดิมของ socket นี้ออกก่อนเสมอหากเคย join มาก่อน
      cleanupSocketRoomMembership(io, socket);

      const authUserId: string | undefined = socket.data.authenticatedUserId;
      const roomExists = hasRoom(roomCode);

      if (roomExists) {
        const meta = getRoomMeta(roomCode);
        const rejoinSlot = isReconnect && meta ? findDisconnectedSlot(roomCode, trimmedUsername, authUserId) : undefined;

        // กรณี Fast-F5 ที่ซ็อกเก็ตเดิมยังไม่ทัน disconnect: ย้ายสิทธิ์ผู้เล่นตัวจริงมาที่ซ็อกเก็ตใหม่ทันที
        let activeReplacement: { wasHost: boolean; role: string; username: string; authUserId?: string } | undefined;
        if (isReconnect && !rejoinSlot && meta) {
          const activeSocketIds = getRoomUsers(roomCode);
          if (activeSocketIds) {
            for (const sid of Array.from(activeSocketIds)) {
              const existingUser = getUser(sid);
              if (!existingUser) continue;
              const matchedByAuth = existingUser.authenticatedUserId && authUserId && existingUser.authenticatedUserId === authUserId;
              const matchedUnauth = !existingUser.authenticatedUserId && existingUser.username === trimmedUsername;
              if (matchedByAuth || matchedUnauth) {
                const wasHost = isRoomHost(roomCode, sid);
                detachSocketOnly(sid);
                const oldSock = io.sockets.sockets.get(sid);
                oldSock?.leave(roomCode);
                activeReplacement = {
                  wasHost,
                  role: existingUser.role,
                  username: existingUser.username,
                  authUserId: existingUser.authenticatedUserId,
                };
                break;
              }
            }
          }
        }

        const matchedRejoin = rejoinSlot
          ? { isHost: rejoinSlot.isHost, role: rejoinSlot.role, username: rejoinSlot.username, authUserId: rejoinSlot.authUserId, slotKey: rejoinSlot.key }
          : activeReplacement
            ? { isHost: activeReplacement.wasHost, role: activeReplacement.role, username: activeReplacement.username, authUserId: activeReplacement.authUserId, slotKey: undefined }
            : undefined;

        if (matchedRejoin && meta) {
          if (matchedRejoin.slotKey) removeDisconnectedSlot(roomCode, matchedRejoin.slotKey);
          socket.join(roomCode);
          addUserToRoom(socket.id, {
            roomCode,
            role: matchedRejoin.role,
            username: matchedRejoin.username,
            authenticatedUserId: authUserId ?? matchedRejoin.authUserId,
          });
          if (matchedRejoin.isHost) {
            setRoomHostSocket(roomCode, socket.id);
          }

          const ordered = getOrderedRoomUsers(roomCode);
          io.to(roomCode).emit("room_users", ordered);
          io.to(roomCode).emit("partner_reconnected", { username: matchedRejoin.username });

          const activeMap = roomMaps.get(roomCode);
          if (meta.started && activeMap) {
            const hostCurrentRole = meta.liveState?.hostCurrentRole ?? meta.settings.hostInitialRole ?? "driver";
            const assignedRole = matchedRejoin.isHost
              ? hostCurrentRole
              : hostCurrentRole === "driver"
                ? "navigator"
                : "driver";

            socket.emit("rejoin_game", {
              mapData: activeMap,
              liveState: meta.liveState,
              role: assignedRole,
              isHost: matchedRejoin.isHost,
              chatHistory: getChatHistory(roomCode),
              settings: { ...meta.settings },
              hostClearedStages: [...meta.hostClearedStages],
              hostIsAdmin: meta.hostIsAdmin,
              players: ordered,
            });
            return;
          }

          const statePayload = getRoomStatePayload(roomCode);
          if (meta.inStageSelect) {
            socket.emit("return_to_stage_select", statePayload);
            if (meta.stagePrepOpen) {
              socket.emit("stage_prep_opened", {
                settings: { ...meta.settings },
                prepReady: Array.from(meta.prepReadyUsers),
              });
            }
          } else {
            if (isReconnect) {
              socket.emit("rejoin_lobby", statePayload);
            } else if (statePayload) {
              socket.emit("room_state", statePayload);
            }
          }
          socket.emit("room_visibility", { isPublic: meta.isPublic });
          return;
        }
      }

      if (isReconnect) {
        socket.emit("join_error", "Session expired or room no longer exists.");
        return;
      }

      const isNewRoom = !roomExists;
      if (isNewRoom) {
        if (role !== "driver") {
          socket.emit("join_error", "Room not found or invalid code.");
          return;
        }
      } else {
        if (role === "driver") {
          socket.emit("join_error", "Room already has a host.");
          return;
        }
        if (role !== "navigator") {
          socket.emit("join_error", "Invalid role.");
          return;
        }
        if (isRoomFull(roomCode)) {
          socket.emit("join_error", "Room is full.");
          return;
        }
        if (getRoomMeta(roomCode)?.started) {
          socket.emit("join_error", "Game already started.");
          return;
        }
        const existingNames = getPlayerNamesInRoom(roomCode);
        if (existingNames.some((n) => n.toLowerCase() === trimmedUsername.toLowerCase())) {
          socket.emit("join_error", "That username is already used in this room.");
          return;
        }
      }

      socket.join(roomCode);
      addUserToRoom(socket.id, {
        roomCode,
        role,
        username: trimmedUsername,
        authenticatedUserId: authUserId,
      });
      if (isNewRoom) {
        createRoomMeta(roomCode, socket.id, trimmedUsername, authUserId);
      }
      initChatLog(roomCode);

      console.log(`User ${trimmedUsername} (${socket.id}) joined room ${roomCode} as ${role}`);

      socket.to(roomCode).emit("user_joined", { username: trimmedUsername, role });

      const usersInRoom = getOrderedRoomUsers(roomCode);
      io.to(roomCode).emit("room_users", usersInRoom);
      socket.emit("room_visibility", { isPublic: getRoomMeta(roomCode)?.isPublic ?? false });

      const initialState = getRoomStatePayload(roomCode);
      if (initialState) {
        socket.emit("room_state", initialState);
      }

      // โหลดข้อมูลความก้าวหน้าและสิทธิ์จากฐานข้อมูลด้วย authenticatedUserId เท่านั้น
      if (authUserId) {
        lookupAuthenticatedUser(authUserId).then(({ coins, clearedStages, isAdmin }) => {
          const currentUser = getUser(socket.id);
          if (!currentUser || currentUser.roomCode !== roomCode) return;

          if (isNewRoom && isRoomHost(roomCode, socket.id)) {
            const meta = getRoomMeta(roomCode);
            if (!meta) return;
            setHostProgression(roomCode, clearedStages, isAdmin);
            if (!meta.started && !meta.inStageSelect) {
              updateRoomSettings(roomCode, {
                selectedStageId: getInitialSelectedStageId(clearedStages, meta.settings.adminOverride),
              });
            }
            const updatedState = getRoomStatePayload(roomCode);
            if (updatedState) {
              io.to(roomCode).emit("room_state", updatedState);
            }
          } else if (!isNewRoom) {
            io.to(socket.id).emit("progression_updated", { coins, clearedStages });
          }
        });
      }
    });

    // สลับสถานะห้องสาธารณะ/ส่วนตัว (อนุญาตเฉพาะ Host)
    socket.on("set_room_visibility", ({ isPublic }: { isPublic: boolean }) => {
      const user = getUser(socket.id);
      if (!user) return;
      const result = setRoomPublic(user.roomCode, socket.id, !!isPublic);
      if (result !== null) {
        io.to(user.roomCode).emit("room_visibility", { isPublic: result });
      }
    });

    // เปิดหน้าเลือกด่าน (อนุญาตเฉพาะ Host)
    socket.on("open_stage_select", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || meta.started) return;
      if ((getRoomUsers(user.roomCode)?.size ?? 0) < 2) return;
      setRoomStarted(user.roomCode, false);
      setInStageSelect(user.roomCode, true);
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      const initialStageId = getInitialSelectedStageId(
        meta.hostClearedStages,
        meta.settings.adminOverride
      );
      updateRoomSettings(user.roomCode, { selectedStageId: initialStageId });
      io.to(user.roomCode).emit("stage_select_opened", {
        settings: { ...meta.settings },
        hostClearedStages: [...meta.hostClearedStages],
        hostIsAdmin: meta.hostIsAdmin,
      });
    });

    // เลือกด่านที่ต้องการเล่น หรือล้างการเลือกเมื่อ stageId === '' (อนุญาตเฉพาะ Host)
    socket.on("select_stage", ({ stageId }: { stageId: string }) => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || meta.started) return;

      if (stageId === "") {
        const clearedSettings = updateRoomSettings(user.roomCode, { selectedStageId: "" });
        if (meta.stagePrepOpen) {
          clearPrepReady(user.roomCode);
          io.to(user.roomCode).emit("prep_ready_updated", { prepReady: [], username: user.username, isReady: false });
        }
        if (clearedSettings) {
          io.to(user.roomCode).emit("stage_selected", { settings: clearedSettings });
        }
        return;
      }

      const stage = getStageById(stageId);
      if (!stage || !stage.implementedInBuild) return;
      if (!isStageUnlockedForHost(stageId, meta.hostClearedStages, meta.settings.adminOverride)) {
        return;
      }

      const stageChanged = stageId !== meta.settings.selectedStageId;
      const updatedSettings = updateRoomSettings(user.roomCode, { selectedStageId: stageId });
      if (stageChanged && meta.stagePrepOpen) {
        clearPrepReady(user.roomCode);
        io.to(user.roomCode).emit("prep_ready_updated", { prepReady: [], username: user.username, isReady: false });
      }
      if (updatedSettings) {
        io.to(user.roomCode).emit("stage_selected", { settings: updatedSettings });
      }
    });

    // อัปเดตการตั้งค่าห้อง เช่น adminOverride หรือ swapMode (อนุญาตเฉพาะ Host)
    socket.on("update_room_settings", async (partial: Partial<RoomSettings>) => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id) || !partial) return;
      const roomCode = user.roomCode;
      const meta = getRoomMeta(roomCode);
      if (!meta || meta.started) return;

      const nextPartial: Partial<RoomSettings> = {};
      let shouldBroadcastRoomState = false;

      if (partial.adminOverride !== undefined) {
        if (partial.adminOverride === true) {
          // ตรวจสอบสิทธิ์ Admin จากฐานข้อมูลด้วย socket.data.authenticatedUserId เท่านั้น
          const authUserId: string | undefined = socket.data.authenticatedUserId;
          const dbProg = await lookupAuthenticatedUser(authUserId);

          // Post-await guard: ตรวจสอบว่าห้องและสิทธิ์ Host ยังอยู่หลัง await
          if (!hasRoom(roomCode) || !isRoomHost(roomCode, socket.id)) return;
          const freshMeta = getRoomMeta(roomCode);
          if (!freshMeta) return;

          const nextCleared =
            dbProg.clearedStages.length > 0 ? dbProg.clearedStages : freshMeta.hostClearedStages;
          if (freshMeta.hostIsAdmin !== dbProg.isAdmin || dbProg.clearedStages.length > 0) {
            setHostProgression(roomCode, nextCleared, dbProg.isAdmin);
            shouldBroadcastRoomState = true;
          } else if (!dbProg.isAdmin) {
            // ล้างและซิงค์สถานะให้แน่ใจว่า client ไม่มี hostIsAdmin ค้างอยู่
            setHostProgression(roomCode, freshMeta.hostClearedStages, false);
            shouldBroadcastRoomState = true;
          }
          nextPartial.adminOverride = dbProg.isAdmin === true;
        } else {
          nextPartial.adminOverride = false;
        }
      }

      const currentMeta = getRoomMeta(roomCode);
      if (!currentMeta) return;

      if (partial.swapMode && VALID_SWAP_MODES.includes(partial.swapMode)) {
        nextPartial.swapMode = partial.swapMode;
      }

      if (
        typeof partial.customSwapTime === "number" &&
        Number.isFinite(partial.customSwapTime) &&
        partial.customSwapTime > 0
      ) {
        nextPartial.customSwapTime = partial.customSwapTime;
      }

      if (partial.hostInitialRole === "driver" || partial.hostInitialRole === "navigator") {
        nextPartial.hostInitialRole = partial.hostInitialRole;
      }

      const effectiveAdminOverride = nextPartial.adminOverride ?? currentMeta.settings.adminOverride;
      if (partial.selectedStageId !== undefined) {
        if (partial.selectedStageId === "") {
          nextPartial.selectedStageId = "";
        } else {
          const stage = getStageById(partial.selectedStageId);
          if (
            stage &&
            stage.implementedInBuild &&
            isStageUnlockedForHost(stage.id, currentMeta.hostClearedStages, effectiveAdminOverride)
          ) {
            nextPartial.selectedStageId = stage.id;
          }
        }
      } else if (nextPartial.adminOverride !== undefined) {
        nextPartial.selectedStageId = getInitialSelectedStageId(
          currentMeta.hostClearedStages,
          effectiveAdminOverride
        );
      }

      const roleOrSwapChanged =
        (nextPartial.hostInitialRole !== undefined &&
          nextPartial.hostInitialRole !== currentMeta.settings.hostInitialRole) ||
        (nextPartial.swapMode !== undefined &&
          nextPartial.swapMode !== currentMeta.settings.swapMode) ||
        (nextPartial.customSwapTime !== undefined &&
          nextPartial.customSwapTime !== currentMeta.settings.customSwapTime) ||
        (nextPartial.selectedStageId !== undefined &&
          nextPartial.selectedStageId !== currentMeta.settings.selectedStageId) ||
        (nextPartial.adminOverride !== undefined &&
          nextPartial.adminOverride !== currentMeta.settings.adminOverride);

      const updatedSettings = updateRoomSettings(roomCode, nextPartial);
      if (roleOrSwapChanged && currentMeta.stagePrepOpen) {
        clearPrepReady(roomCode);
        io.to(roomCode).emit("prep_ready_updated", {
          prepReady: [],
          username: user.username,
          isReady: false,
        });
      }
      if (shouldBroadcastRoomState) {
        const statePayload = getRoomStatePayload(roomCode);
        if (statePayload) {
          io.to(roomCode).emit("room_state", statePayload);
        }
      }
      if (updatedSettings) {
        io.to(roomCode).emit("room_settings_updated", { settings: updatedSettings });
      }
    });

    // เปิด Modal เตรียมตัวก่อนเริ่มด่าน (อนุญาตเฉพาะ Host และต้องมีด่านที่เลือกและปลดล็อกแล้ว)
    socket.on("open_stage_prep", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || meta.started || !meta.settings.selectedStageId) return;
      if ((getRoomUsers(user.roomCode)?.size ?? 0) < 2) return;
      const chosen = getStageById(meta.settings.selectedStageId);
      if (
        !chosen ||
        !chosen.implementedInBuild ||
        !isStageUnlockedForHost(chosen.id, meta.hostClearedStages, meta.settings.adminOverride)
      ) {
        return;
      }
      setStagePrepOpen(user.roomCode, true);
      clearPrepReady(user.roomCode);
      io.to(user.roomCode).emit("stage_prep_opened", {
        settings: { ...meta.settings },
        prepReady: [],
      });
    });

    // ปิด Modal เตรียมตัวก่อนเริ่มด่าน (อนุญาตเฉพาะ Host)
    socket.on("close_stage_prep", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || meta.started) return;
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      io.to(user.roomCode).emit("stage_prep_closed", {});
    });

    // แชตขนาดเล็กสำหรับตกลงบทบาทและการตั้งค่าในหน้า Stage Prep (ไม่บันทึกลง MatchLog วิจัย)
    socket.on("prep_chat_message", (data?: { text?: string }) => {
      const user = getUser(socket.id);
      if (!user || typeof data?.text !== "string") return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || !meta.stagePrepOpen || meta.started) return;
      const trimmed = data.text.trim().slice(0, 300);
      if (!trimmed) return;
      io.to(user.roomCode).emit("prep_chat_message", {
        sender: user.username,
        text: trimmed,
        timestamp: new Date().toISOString(),
      });
    });

    // สลับสถานะพร้อมของผู้เล่นในหน้า Stage Prep
    socket.on("toggle_prep_ready", (data?: { ready?: boolean }) => {
      const user = getUser(socket.id);
      if (!user) return;
      const meta = getRoomMeta(user.roomCode);
      if (!meta || !meta.stagePrepOpen || meta.started) return;
      const { prepReady, isReady } = togglePrepReady(user.roomCode, user.username, data?.ready);
      io.to(user.roomCode).emit("prep_ready_updated", {
        prepReady,
        username: user.username,
        isReady,
      });
    });

    // ส่งต่อข้อความแชตระหว่างผู้เล่นในห้องและบันทึกลงหน่วยความจำ
    socket.on("chat_message", ({ text }: { text?: string }) => {
      const user = getUser(socket.id);
      if (!user || typeof text !== "string") return;
      const trimmed = text.trim().slice(0, 500);
      if (!trimmed) return;
      const entry: ChatLogEntry = {
        sender: user.username,
        text: trimmed,
        timestamp: new Date().toISOString(),
      };
      addChatEntry(user.roomCode, entry);
      socket.to(user.roomCode).emit("chat_message", { text: trimmed, sender: user.username });
    });

    // เริ่มต้นเกม สร้างแผนที่เขาวงกตตามด่านที่เลือก และกระจายข้อมูลไปยังผู้เล่นทั้งสองฝ่าย (อนุญาตเฉพาะ Host)
    socket.on("start_game", (data?: { stageId?: string }) => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      if ((getRoomUsers(user.roomCode)?.size ?? 0) < 2) return;

      const meta = getRoomMeta(user.roomCode);
      // หากกำลังเปิดหน้า Stage Prep อยู่ ต้องรอให้ผู้เล่นคนที่ 2 (Partner) กด READY ก่อนเสมอ
      if (meta?.stagePrepOpen) {
        const ordered = getOrderedRoomUsers(user.roomCode);
        const partner = ordered[1];
        if (!partner || !meta.prepReadyUsers.has(partner.username)) {
          return;
        }
      }

      let targetStageId = meta?.settings.selectedStageId ?? "";
      let stageOverridden = false;

      if (data?.stageId) {
        const overrideStage = getStageById(data.stageId);
        const canUseOverride =
          overrideStage &&
          overrideStage.implementedInBuild &&
          (!meta || isStageUnlockedForHost(overrideStage.id, meta.hostClearedStages, meta.settings.adminOverride));
        if (!canUseOverride) return;
        targetStageId = overrideStage.id;
        stageOverridden = true;
        updateRoomSettings(user.roomCode, { selectedStageId: targetStageId });
      }

      if (!targetStageId) return;
      const stage = getStageById(targetStageId);
      if (
        !stage ||
        !stage.implementedInBuild ||
        (meta && !isStageUnlockedForHost(stage.id, meta.hostClearedStages, meta.settings.adminOverride))
      ) {
        return;
      }
      const hostInitialRole = meta?.settings.hostInitialRole ?? "driver";
      const mapData: GeneratedMap = {
        ...generateMapForStage(stage),
        hostInitialRole,
      };

      roomMaps.set(user.roomCode, mapData);
      setRoomStarted(user.roomCode, true);
      setInStageSelect(user.roomCode, false);
      setStagePrepOpen(user.roomCode, false);
      resetMatchEnded(user.roomCode);
      clearPrepReady(user.roomCode);
      reinitChatLog(user.roomCode);
      initLiveMatchSnapshot(user.roomCode, {
        playerX: mapData.start.x,
        playerY: mapData.start.y,
        direction: "up",
        blocksLeft: mapData.maxBlocks,
        availableQuota: mapData.maxBlocks,
        dungeonTimeLeft: mapData.dungeonTime,
        swapTimeLeft: mapData.swapTime,
        hostCurrentRole: hostInitialRole,
        workspaceXml: "<xml></xml>",
        isWin: false,
        isLose: false,
        loseReason: null,
        executionError: null,
      });

      if (stageOverridden && meta) {
        io.to(user.roomCode).emit("room_settings_updated", { settings: { ...meta.settings } });
      }
      io.to(user.roomCode).emit("start_game", mapData);
    });

    // บันทึกผลการกดรันโปรแกรมบล็อกแต่ละรอบ
    socket.on("run_result", (data: { blocks?: unknown; success?: boolean; failReason?: string | null }) => {
      const user = getUser(socket.id);
      if (!user || !Array.isArray(data?.blocks)) return;
      const blocks = data.blocks.filter((b): b is string => typeof b === "string").slice(0, 100);
      addRunAttempt(user.roomCode, {
        timestamp: new Date().toISOString(),
        blocks,
        attemptNumber: getRunAttemptCount(user.roomCode) + 1,
        success: !!data.success,
        failReason: typeof data.failReason === "string" ? data.failReason : null,
      });
    });

    // จัดการเมื่อเกมจบ (มี Idempotency Lock ป้องกันการให้รางวัลซ้ำจากการส่งพร้อมกัน)
    socket.on("end_game", async (data: { result: string; timeUsed?: number; blocksUsed?: number }) => {
      const user = getUser(socket.id);
      if (!user) return;
      if (!tryClaimMatchEnd(user.roomCode)) return;

      const entry: ChatLogEntry = {
        sender: "[SYSTEM]",
        text: `Game ended: ${data.result}`,
        timestamp: new Date().toISOString(),
      };
      addChatEntry(user.roomCode, entry);

      // จัดกลุ่มผลลัพธ์เป็น win หรือ lose
      const normalizedResult: 'win' | 'lose' = data.result === 'win' ? 'win' : 'lose';

      // อัปเดตด่านที่ผ่านในหน่วยความจำห้องชั่วคราว (จะ rollback หาก Transaction ล้มเหลว)
      const metaSnapshot = getRoomMeta(user.roomCode);
      const prevClearedStages = metaSnapshot ? [...metaSnapshot.hostClearedStages] : [];
      const activeMap = roomMaps.get(user.roomCode);
      if (normalizedResult === 'win' && activeMap?.stageId) {
        const meta = getRoomMeta(user.roomCode);
        if (meta && !meta.hostClearedStages.includes(activeMap.stageId)) {
          setHostProgression(
            user.roomCode,
            [...meta.hostClearedStages, activeMap.stageId],
            meta.hostIsAdmin
          );
          const immediateState = getRoomStatePayload(user.roomCode);
          if (immediateState) {
            io.to(user.roomCode).emit("room_state", immediateState);
          }
        }
      }

      // แยกสาเหตุการแพ้ (เวลาหมด หรือบล็อกหมด)
      let failReason: string | undefined;
      if (data.result === 'lose_time') failReason = 'time';
      else if (data.result === 'lose_blocks') failReason = 'blocks';

      let gameMetrics;
      if (data.timeUsed !== undefined && data.blocksUsed !== undefined) {
        gameMetrics = {
          result: normalizedResult,
          timeUsed: data.timeUsed,
          blocksUsed: data.blocksUsed,
          failReason,
        };
      }

      const orderedUsers = getOrderedRoomUsers(user.roomCode);
      const updatedProgression = await saveChatLog(
        user.roomCode,
        getPlayerNamesInRoom(user.roomCode),
        gameMetrics,
        roomMaps.get(user.roomCode),
        orderedUsers
      );

      // คืนค่า hostClearedStages เดิมหาก DB transaction ล้มเหลวเพื่อไม่ให้ memory ไม่ตรง DB
      if (!updatedProgression && normalizedResult === 'win' && hasRoom(user.roomCode)) {
        const currentMeta = getRoomMeta(user.roomCode);
        if (currentMeta) {
          setHostProgression(user.roomCode, prevClearedStages, currentMeta.hostIsAdmin);
          const rollbackState = getRoomStatePayload(user.roomCode);
          if (rollbackState) {
            io.to(user.roomCode).emit("room_state", rollbackState);
          }
        }
      }

      // ส่งอัปเดตเหรียญและด่านที่ผ่านไปยังผู้เล่นที่ยืนยันตัวตนแล้วแต่ละคนในห้อง
      if (updatedProgression && hasRoom(user.roomCode)) {
        const roomUserIds = getRoomUsers(user.roomCode);
        let hostProgressionUpdated = false;
        if (roomUserIds) {
          for (const memberSocketId of roomUserIds) {
            const u = getUser(memberSocketId);
            if (!u || !u.authenticatedUserId) continue;
            const prog = updatedProgression.get(u.authenticatedUserId);
            if (!prog) continue;

            io.to(memberSocketId).emit("coins_updated", {
              coins: prog.coins,
              clearedStages: prog.clearedStages,
            });
            io.to(memberSocketId).emit("progression_updated", {
              coins: prog.coins,
              clearedStages: prog.clearedStages,
            });
            if (isRoomHost(user.roomCode, memberSocketId)) {
              const meta = getRoomMeta(user.roomCode);
              setHostProgression(user.roomCode, prog.clearedStages, meta?.hostIsAdmin ?? false);
              hostProgressionUpdated = true;
            }
          }
        }
        if (hostProgressionUpdated) {
          const statePayload = getRoomStatePayload(user.roomCode);
          if (statePayload) {
            io.to(user.roomCode).emit("room_state", statePayload);
          }
        }
      }

      io.to(user.roomCode).emit("chat_log_saved");
    });

    // ซิงค์สถานะเกมและตำแหน่งตัวละครแบบ Real-time + อัปเดต Snapshot สำหรับ Rejoin
    socket.on("sync_game_state", (state) => {
      const user = getUser(socket.id);
      if (user) {
        if (state && typeof state === "object") {
          const snapshotPatch: Record<string, unknown> = {};
          const keys = [
            "playerX", "playerY", "direction", "blocksLeft", "availableQuota",
            "dungeonTimeLeft", "swapTimeLeft", "isWin", "isLose", "loseReason", "executionError",
          ];
          for (const k of keys) {
            if (state[k] !== undefined) snapshotPatch[k] = state[k];
          }
          if (state.reset && state.hostInitialRole) {
            snapshotPatch.hostCurrentRole = state.hostInitialRole;
          }
          if (Object.keys(snapshotPatch).length > 0) {
            updateLiveMatchSnapshot(user.roomCode, snapshotPatch);
          }
        }
        socket.to(user.roomCode).emit("sync_game_state", state);
      }
    });

    // ซิงค์ผังบล็อกคำสั่ง (XML) จาก Driver ไปยัง Navigator
    socket.on("sync_blockly", (workspaceXml) => {
      const user = getUser(socket.id);
      if (user) {
        if (typeof workspaceXml === "string") {
          updateLiveMatchSnapshot(user.roomCode, { workspaceXml });
        }
        socket.to(user.roomCode).emit("sync_blockly", workspaceXml);
      }
    });

    // ซิงค์การไฮไลต์บล็อกที่กำลังประมวลผล
    socket.on("highlight_block", (blockId) => {
      const user = getUser(socket.id);
      if (user) {
        socket.to(user.roomCode).emit("highlight_block", blockId);
      }
    });

    // สลับบทบาทระหว่าง Driver และ Navigator (เฉพาะผู้ถือบทบาท Driver ปัจจุบันเท่านั้น)
    socket.on("trigger_role_swap", (data) => {
      const user = getUser(socket.id);
      if (!user) return;
      const meta = getRoomMeta(user.roomCode);
      const senderIsHost = isRoomHost(user.roomCode, socket.id);
      if (meta?.liveState) {
        const senderIsDriver = senderIsHost
          ? meta.liveState.hostCurrentRole === "driver"
          : meta.liveState.hostCurrentRole === "navigator";
        if (!senderIsDriver) return;
        const nextHostRole = senderIsHost ? "navigator" : "driver";
        updateLiveMatchSnapshot(user.roomCode, {
          hostCurrentRole: nextHostRole,
          swapTimeLeft: typeof data?.swapTimeLeft === "number" ? data.swapTimeLeft : meta.liveState.swapTimeLeft,
          workspaceXml: "<xml></xml>",
        });
      }
      socket.to(user.roomCode).emit("role_swap", {
        newRole: "driver",
        swapTimeLeft: data?.swapTimeLeft,
      });
    });

    // ล้างกล่องข้อความแชตสำหรับทุกคนในห้อง (อนุญาตเฉพาะ Host)
    socket.on("reset_chat", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      io.to(user.roomCode).emit("reset_chat");
    });

    // ผู้เล่นในห้องขอย้อนกลับจากในด่านไปหน้าเลือกด่าน (Stage Select)
    socket.on("return_to_stage_select", (ack?: () => void) => {
      const user = getUser(socket.id);
      if (!user) {
        socket.emit("room_destroyed", { reason: "Room session no longer exists." });
        if (typeof ack === "function") ack();
        return;
      }
      saveChatLog(user.roomCode, getPlayerNamesInRoom(user.roomCode), undefined, roomMaps.get(user.roomCode));
      roomMaps.delete(user.roomCode);
      setRoomStarted(user.roomCode, false);
      setInStageSelect(user.roomCode, true);
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      const meta = getRoomMeta(user.roomCode);
      if (meta) {
        meta.liveState = null;
        updateRoomSettings(user.roomCode, {
          selectedStageId: getInitialSelectedStageId(
            meta.hostClearedStages,
            meta.settings.adminOverride
          ),
        });
      }
      const statePayload = getRoomStatePayload(user.roomCode);
      io.to(user.roomCode).emit("return_to_stage_select", statePayload);
      io.to(user.roomCode).emit("room_visibility", { isPublic: getRoomMeta(user.roomCode)?.isPublic ?? false });
      if (typeof ack === "function") ack();
    });

    // ผู้เล่นขอย้อนกลับไปหน้าล็อบบี้
    socket.on("return_to_lobby", (ack?: () => void) => {
      const user = getUser(socket.id);
      if (!user) {
        socket.emit("room_destroyed", { reason: "Room session no longer exists." });
        if (typeof ack === "function") ack();
        return;
      }
      saveChatLog(user.roomCode, getPlayerNamesInRoom(user.roomCode), undefined, roomMaps.get(user.roomCode));
      roomMaps.delete(user.roomCode);
      setRoomStarted(user.roomCode, false);
      setInStageSelect(user.roomCode, false);
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      const meta = getRoomMeta(user.roomCode);
      if (meta) meta.liveState = null;
      io.to(user.roomCode).emit("return_to_lobby");
      io.to(user.roomCode).emit("room_visibility", { isPublic: getRoomMeta(user.roomCode)?.isPublic ?? false });
      if (typeof ack === "function") ack();
    });

    // รีเซ็ตประวัติ Log และปลดล็อกแมตช์เมื่อเริ่มเกมรอบใหม่ (อนุญาตเฉพาะ Host)
    socket.on("reset_game", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      resetMatchEnded(user.roomCode);
      reinitChatLog(user.roomCode);
      const activeMap = roomMaps.get(user.roomCode);
      const meta = getRoomMeta(user.roomCode);
      if (activeMap && meta) {
        initLiveMatchSnapshot(user.roomCode, {
          playerX: activeMap.start.x,
          playerY: activeMap.start.y,
          direction: "up",
          blocksLeft: activeMap.maxBlocks,
          availableQuota: activeMap.maxBlocks,
          dungeonTimeLeft: activeMap.dungeonTime,
          swapTimeLeft: activeMap.swapTime,
          hostCurrentRole: meta.settings.hostInitialRole ?? "driver",
          workspaceXml: "<xml></xml>",
          isWin: false,
          isLose: false,
          loseReason: null,
          executionError: null,
        });
      }
    });

    // ส่งข้อความแจ้งเตือนเมื่อตัวละครชนสิ่งกีดขวาง (กำแพง, หิน, หนาม, หลุมพราง)
    socket.on("obstacle_hit", ({ type, x, y }: { type: string; x: number; y: number; playerName?: string }) => {
      const user = getUser(socket.id);
      if (user && Number.isFinite(x) && Number.isFinite(y)) {
        const playableSize = roomMaps.get(user.roomCode)?.playableSize ?? 13;
        const coord = formatBoardCoord(x, y, playableSize);
        const messages: Record<string, string> = {
          wall: `${user.username} hit a wall at ${coord} → Program Stop`,
          rock: `${user.username} hit a rock at ${coord} → Program Stop`,
          spike: `${user.username} hit a spike at ${coord} → Bounced back 1 space`,
          trap: `${user.username} fell in a hole at ${coord} → Back to start`,
        };
        const text = messages[type] || `${user.username} hit an obstacle at ${coord}`;
        const entry: ChatLogEntry = {
          sender: "[SYSTEM]",
          text,
          timestamp: new Date().toISOString(),
        };
        addChatEntry(user.roomCode, entry);
        io.to(user.roomCode).emit("chat_message", { sender: "[SYSTEM]", text });
      }
    });

    // จัดการเมื่อการเชื่อมต่อ Socket หลุด (รองรับ Grace-Period Rejoin หากไม่ใช่การกด Leave เอง)
    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
      const authUserId: string | undefined = socket.data.authenticatedUserId;
      if (authUserId) {
        unregisterSocket(authUserId, socket.id);
      }
      if (socket.data.explicitLeave) {
        cleanupSocketRoomMembership(io, socket);
      } else {
        handleUnexpectedDisconnect(io, socket);
      }
    });
  });
}
