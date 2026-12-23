import mongoose from "mongoose";
import { setSessionIo, registerSocket, unregisterSocket } from "./sessionManager";
import { Server, Socket } from "socket.io";
import { ChatLogEntry } from "./types";
import {
  addUserToRoom, removeUserFromRoom, getUser,
  hasRoom, getPlayerNamesInRoom, getUserListForRoom, isRoomEmpty, getRoomUsers,
  createRoomMeta, getRoomMeta, setRoomPublic, setRoomStarted, isRoomFull,
  isRoomHost, updateRoomSettings, setHostProgression, togglePrepReady,
  clearPrepReady, getRoomStatePayload, resetMatchEnded, tryClaimMatchEnd,
  getOrderedRoomUsers, setStagePrepOpen
} from "./roomManager";
import {
  initChatLog, addChatEntry, saveChatLog, deleteChatLog, addRunAttempt, reinitChatLog, getRunAttemptCount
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

/**
 * ล้างสถานะการอยู่ในห้องเดิมของ Socket ก่อนเข้าห้องใหม่หรือเมื่อ Disconnect
 * รวมถึงทำลายห้องและล้างสมาชิกที่เหลือหากห้องไม่สามารถเล่นต่อได้
 */
function cleanupSocketRoomMembership(io: Server, socket: Socket) {
  const user = getUser(socket.id);
  if (!user) return;

  const { roomCode } = user;
  socket.leave(roomCode);
  removeUserFromRoom(socket.id);

  if (isRoomEmpty(roomCode)) {
    saveChatLog(roomCode, [], undefined, roomMaps.get(roomCode));
    deleteChatLog(roomCode);
    roomMaps.delete(roomCode);
    return;
  }

  // แจ้งเตือนผู้เล่นอีกคนที่ยังอยู่ในห้องว่าคู่หูหลุด และปิดห้องเนื่องจากต้องใช้ผู้เล่น 2 คน
  io.to(roomCode).emit("room_destroyed", { reason: "Your partner has disconnected." });

  const remainingUsers = getRoomUsers(roomCode);
  if (remainingUsers) {
    for (const remainingSocketId of Array.from(remainingUsers)) {
      const s = io.sockets.sockets.get(remainingSocketId);
      if (s) {
        s.leave(roomCode);
      }
      removeUserFromRoom(remainingSocketId);
    }
  }
  deleteChatLog(roomCode);
  roomMaps.delete(roomCode);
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
        socket.emit("force_logout", { reason: "บัญชีนี้มีการเข้าสู่ระบบจากอุปกรณ์อื่น" });
        socket.disconnect(true);
        return;
      }
      socket.data.authenticatedUserId = rawUserId;
    }

    // จัดการคำขอเข้าร่วมห้อง หรือสร้างห้องใหม่
    socket.on("join_room", ({ roomCode, role, username }) => {
      if (!roomCode || typeof roomCode !== "string" || !username || typeof username !== "string") {
        socket.emit("join_error", "Invalid room code or username.");
        return;
      }

      // ล้างห้องเดิมของ socket นี้ออกก่อนเสมอหากเคย join มาก่อน
      cleanupSocketRoomMembership(io, socket);

      const isNewRoom = !hasRoom(roomCode);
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
      }

      const authUserId: string | undefined = socket.data.authenticatedUserId;

      socket.join(roomCode);
      addUserToRoom(socket.id, {
        roomCode,
        role,
        username,
        authenticatedUserId: authUserId,
      });
      if (isNewRoom) {
        createRoomMeta(roomCode, socket.id, username, authUserId);
      }
      initChatLog(roomCode);

      console.log(`User ${username} (${socket.id}) joined room ${roomCode} as ${role}`);

      socket.to(roomCode).emit("user_joined", { username, role });

      const usersInRoom = getUserListForRoom(roomCode);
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
            setHostProgression(roomCode, clearedStages, isAdmin);
            const meta = getRoomMeta(roomCode);
            if (meta && !meta.started) {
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
      setRoomStarted(user.roomCode, false);
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      const meta = getRoomMeta(user.roomCode);
      if (!meta) return;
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
      if (!meta) return;

      if (stageId === "") {
        const clearedSettings = updateRoomSettings(user.roomCode, { selectedStageId: "" });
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

      const updatedSettings = updateRoomSettings(user.roomCode, { selectedStageId: stageId });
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
      if (!meta) return;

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
          nextPartial.customSwapTime !== currentMeta.settings.customSwapTime);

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
      if (!meta || !meta.settings.selectedStageId) return;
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
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      io.to(user.roomCode).emit("stage_prep_closed", {});
    });

    // แชตขนาดเล็กสำหรับตกลงบทบาทและการตั้งค่าในหน้า Stage Prep (ไม่บันทึกลง MatchLog วิจัย)
    socket.on("prep_chat_message", (data?: { text?: string }) => {
      const user = getUser(socket.id);
      if (!user || typeof data?.text !== "string") return;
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
      const { prepReady, isReady } = togglePrepReady(user.roomCode, user.username, data?.ready);
      io.to(user.roomCode).emit("prep_ready_updated", {
        prepReady,
        username: user.username,
        isReady,
      });
    });

    // ส่งต่อข้อความแชตระหว่างผู้เล่นในห้องและบันทึกลงหน่วยความจำ
    socket.on("chat_message", ({ text, sender }) => {
      const user = getUser(socket.id);
      if (user) {
        const entry: ChatLogEntry = {
          sender,
          text,
          timestamp: new Date().toISOString(),
        };
        addChatEntry(user.roomCode, entry);
        socket.to(user.roomCode).emit("chat_message", { text, sender });
      }
    });

    // เริ่มต้นเกม สร้างแผนที่เขาวงกตตามด่านที่เลือก และกระจายข้อมูลไปยังผู้เล่นทั้งสองฝ่าย (อนุญาตเฉพาะ Host)
    socket.on("start_game", (data?: { stageId?: string }) => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;

      const meta = getRoomMeta(user.roomCode);
      // หากกำลังเปิดหน้า Stage Prep อยู่ ต้องรอให้ผู้เล่นคนที่ 2 (Partner) กด READY ก่อนเสมอ
      if (meta?.stagePrepOpen) {
        const ordered = getOrderedRoomUsers(user.roomCode);
        const partner = ordered.find((u) => u.username !== meta.hostName);
        if (!partner || !meta.prepReadyUsers.has(partner.username)) {
          return;
        }
      }

      let targetStageId = meta?.settings.selectedStageId ?? "";

      if (data?.stageId) {
        const overrideStage = getStageById(data.stageId);
        const canUseOverride =
          overrideStage &&
          overrideStage.implementedInBuild &&
          (!meta || isStageUnlockedForHost(overrideStage.id, meta.hostClearedStages, meta.settings.adminOverride));
        if (!canUseOverride) return;
        targetStageId = overrideStage.id;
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
      const mapData: GeneratedMap = {
        ...generateMapForStage(stage),
        hostInitialRole: meta?.settings.hostInitialRole ?? "driver",
      };

      roomMaps.set(user.roomCode, mapData);
      setRoomStarted(user.roomCode, true);
      setStagePrepOpen(user.roomCode, false);
      resetMatchEnded(user.roomCode);
      clearPrepReady(user.roomCode);
      initChatLog(user.roomCode);
      io.to(user.roomCode).emit("start_game", mapData);
    });

    // บันทึกผลการกดรันโปรแกรมบล็อกแต่ละรอบ
    socket.on("run_result", (data: { blocks: string[]; success: boolean; failReason: string | null }) => {
      const user = getUser(socket.id);
      if (user) {
        addRunAttempt(user.roomCode, {
          timestamp: new Date().toISOString(),
          blocks: data.blocks,
          attemptNumber: getRunAttemptCount(user.roomCode) + 1,
          success: data.success,
          failReason: data.failReason,
        });
      }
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

      // อัปเดตด่านที่ผ่านในหน่วยความจำห้องทันทีเพื่อให้ปุ่ม Next Stage ใช้งานได้โดยไม่ต้องรอ Transaction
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

    // ซิงค์สถานะเกมและตำแหน่งตัวละครแบบ Real-time
    socket.on("sync_game_state", (state) => {
      const user = getUser(socket.id);
      if (user) {
        socket.to(user.roomCode).emit("sync_game_state", state);
      }
    });

    // ซิงค์ผังบล็อกคำสั่ง (XML) จาก Driver ไปยัง Navigator
    socket.on("sync_blockly", (workspaceXml) => {
      const user = getUser(socket.id);
      if (user) {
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

    // สลับบทบาทระหว่าง Driver และ Navigator
    socket.on("trigger_role_swap", (data) => {
      const user = getUser(socket.id);
      if (user) {
        socket.to(user.roomCode).emit("role_swap", data);
      }
    });

    // ล้างกล่องข้อความแชตสำหรับทุกคนในห้อง (อนุญาตเฉพาะ Host)
    socket.on("reset_chat", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      io.to(user.roomCode).emit("reset_chat");
    });

    // ผู้เล่นในห้องขอย้อนกลับจากในด่านไปหน้าเลือกด่าน (Stage Select)
    socket.on("return_to_stage_select", () => {
      const user = getUser(socket.id);
      if (!user) return;
      saveChatLog(user.roomCode, getPlayerNamesInRoom(user.roomCode), undefined, roomMaps.get(user.roomCode));
      roomMaps.delete(user.roomCode);
      setRoomStarted(user.roomCode, false);
      setStagePrepOpen(user.roomCode, false);
      clearPrepReady(user.roomCode);
      const meta = getRoomMeta(user.roomCode);
      if (meta) {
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
    });

    // ผู้เล่นขอย้อนกลับไปหน้าล็อบบี้
    socket.on("return_to_lobby", () => {
      const user = getUser(socket.id);
      if (user) {
        saveChatLog(user.roomCode, getPlayerNamesInRoom(user.roomCode), undefined, roomMaps.get(user.roomCode));
        roomMaps.delete(user.roomCode);
        setRoomStarted(user.roomCode, false);
        setStagePrepOpen(user.roomCode, false);
        clearPrepReady(user.roomCode);
        io.to(user.roomCode).emit("return_to_lobby");
        io.to(user.roomCode).emit("room_visibility", { isPublic: getRoomMeta(user.roomCode)?.isPublic ?? false });
      }
    });

    // รีเซ็ตประวัติ Log และปลดล็อกแมตช์เมื่อเริ่มเกมรอบใหม่ (อนุญาตเฉพาะ Host)
    socket.on("reset_game", () => {
      const user = getUser(socket.id);
      if (!user || !isRoomHost(user.roomCode, socket.id)) return;
      resetMatchEnded(user.roomCode);
      reinitChatLog(user.roomCode);
    });

    // ส่งข้อความแจ้งเตือนเมื่อตัวละครชนสิ่งกีดขวาง (กำแพง, หิน, หนาม, หลุมพราง)
    socket.on("obstacle_hit", ({ type, x, y, playerName }: { type: string; x: number; y: number; playerName: string }) => {
      const user = getUser(socket.id);
      if (user) {
        const playableSize = roomMaps.get(user.roomCode)?.playableSize ?? 13;
        const coord = formatBoardCoord(x, y, playableSize);
        const messages: Record<string, string> = {
          wall: `${playerName} hit a wall at ${coord} → Program Stop`,
          rock: `${playerName} hit a rock at ${coord} → Program Stop`,
          spike: `${playerName} hit a spike at ${coord} → Bounced back 1 spaces`,
          trap: `${playerName} fell in a hole at ${coord} → Back to start`,
        };
        const text = messages[type] || `${playerName} hit an obstacle at ${coord}`;
        const entry: ChatLogEntry = {
          sender: "[SYSTEM]",
          text,
          timestamp: new Date().toISOString(),
        };
        addChatEntry(user.roomCode, entry);
        io.to(user.roomCode).emit("chat_message", { sender: "[SYSTEM]", text });
      }
    });

    // จัดการเมื่อการเชื่อมต่อ Socket หลุด
    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
      const authUserId: string | undefined = socket.data.authenticatedUserId;
      if (authUserId) {
        unregisterSocket(authUserId, socket.id);
      }
      cleanupSocketRoomMembership(io, socket);
    });
  });
}
