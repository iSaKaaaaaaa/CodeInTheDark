import { UserInfo } from "./types";
import { DEFAULT_ROOM_SETTINGS, RoomSettings } from "./config/stages";

// แผนที่เก็บ socketId ภายในแต่ละ roomCode (roomCode -> Set<socketId>)
const rooms = new Map<string, Set<string>>();

// แผนที่เก็บข้อมูล UserInfo ของแต่ละการเชื่อมต่อ (socketId -> UserInfo)
const users = new Map<string, UserInfo>();

/** สแนปช็อตสถานะเกมล่าสุดของห้องสำหรับกู้คืนเมื่อผู้เล่นกด F5 / Rejoin */
export interface LiveMatchSnapshot {
  playerX: number;
  playerY: number;
  direction: "up" | "right" | "down" | "left";
  blocksLeft: number;
  availableQuota: number;
  dungeonTimeLeft: number;
  swapTimeLeft: number;
  hostCurrentRole: "driver" | "navigator";
  workspaceXml: string;
  isWin: boolean;
  isLose: boolean;
  loseReason: "blocks" | "time" | null;
  executionError: string | null;
}

export interface DisconnectedSlot {
  key: string;
  isHost: boolean;
  username: string;
  authUserId?: string;
  role: string;
  timer: NodeJS.Timeout;
}

/**
 * ข้อมูลสถานะและสิทธิ์ของห้อง:
 *  - ค่าเริ่มต้นทุกห้องเป็น Private (ต้องใช้รหัส 6 หลักในการเข้าร่วม)
 *  - Host สามารถปรับเป็น Public เพื่อให้แสดงในหน้ารายชื่อห้องสาธารณะได้
 *  - ห้องสาธารณะจะแสดงเฉพาะเมื่อยังไม่เริ่มเกม และมีผู้เล่น 1 คน
 */
export interface RoomMeta {
  hostSocketId: string;
  hostName: string;
  hostUserId?: string;
  isPublic: boolean;
  started: boolean;
  inStageSelect: boolean;
  matchEnded: boolean;
  settings: RoomSettings;
  hostClearedStages: string[];
  hostIsAdmin: boolean;
  stagePrepOpen: boolean;
  prepReadyUsers: Set<string>;
  liveState: LiveMatchSnapshot | null;
  disconnectedSlots: Map<string, DisconnectedSlot>;
}
const roomMeta = new Map<string, RoomMeta>();

/** จำนวนผู้เล่นสูงสุดต่อห้อง (จำกัด 2 คน: Driver และ Navigator) */
export const MAX_PLAYERS_PER_ROOM = 2;

/** สร้าง Metadata ประจำห้องเมื่อ Host ทำการสร้างห้อง */
export function createRoomMeta(
  roomCode: string,
  hostSocketId: string,
  hostName: string,
  hostUserId?: string
) {
  roomMeta.set(roomCode, {
    hostSocketId,
    hostName,
    hostUserId,
    isPublic: false,
    started: false,
    inStageSelect: false,
    matchEnded: false,
    settings: { ...DEFAULT_ROOM_SETTINGS },
    hostClearedStages: [],
    hostIsAdmin: false,
    stagePrepOpen: false,
    prepReadyUsers: new Set<string>(),
    liveState: null,
    disconnectedSlots: new Map<string, DisconnectedSlot>(),
  });
}

export function setInStageSelect(roomCode: string, inStageSelect: boolean) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.inStageSelect = inStageSelect;
}

export function initLiveMatchSnapshot(roomCode: string, snapshot: LiveMatchSnapshot) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.liveState = { ...snapshot };
}

export function updateLiveMatchSnapshot(roomCode: string, partial: Partial<LiveMatchSnapshot>) {
  const meta = roomMeta.get(roomCode);
  if (!meta || !meta.liveState) return;
  meta.liveState = { ...meta.liveState, ...partial };
}

export function clearDisconnectedSlots(roomCode: string) {
  const meta = roomMeta.get(roomCode);
  if (!meta) return;
  for (const slot of meta.disconnectedSlots.values()) {
    clearTimeout(slot.timer);
  }
  meta.disconnectedSlots.clear();
}

export function findDisconnectedSlot(
  roomCode: string,
  username: string,
  authUserId?: string
): DisconnectedSlot | undefined {
  const meta = roomMeta.get(roomCode);
  if (!meta) return undefined;
  for (const slot of meta.disconnectedSlots.values()) {
    if (slot.authUserId) {
      if (authUserId && slot.authUserId === authUserId) return slot;
      // ห้าม fallback เทียบชื่อแทนบัญชีที่มี authenticatedUserId เพื่อป้องกันการแอบอ้างสิทธิ์
      continue;
    }
    if (slot.username === username) return slot;
  }
  return undefined;
}

export function removeDisconnectedSlot(roomCode: string, key: string) {
  const meta = roomMeta.get(roomCode);
  if (!meta) return;
  const slot = meta.disconnectedSlots.get(key);
  if (slot) {
    clearTimeout(slot.timer);
    meta.disconnectedSlots.delete(key);
  }
}

export function addDisconnectedSlot(roomCode: string, slot: DisconnectedSlot) {
  const meta = roomMeta.get(roomCode);
  if (!meta) return;
  const existing = meta.disconnectedSlots.get(slot.key);
  if (existing) clearTimeout(existing.timer);
  meta.disconnectedSlots.set(slot.key, slot);
}

export function setRoomHostSocket(roomCode: string, socketId: string) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.hostSocketId = socketId;
}

export function destroyRoomCompletely(roomCode: string) {
  clearDisconnectedSlots(roomCode);
  const roomUsers = rooms.get(roomCode);
  if (roomUsers) {
    for (const sid of Array.from(roomUsers)) {
      users.delete(sid);
    }
    rooms.delete(roomCode);
  }
  roomMeta.delete(roomCode);
}

/** อัปเดตสถานะการเปิดหน้า Stage Prep ของห้อง */
export function setStagePrepOpen(roomCode: string, isOpen: boolean) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.stagePrepOpen = isOpen;
}

/** รีเซ็ตสถานะจบแมตช์เมื่อเริ่มเกมหรือเริ่มรอบใหม่ */
export function resetMatchEnded(roomCode: string) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.matchEnded = false;
}

/**
 * ล็อกการจบแมตช์แบบอะตอมมิก (Idempotency Lock):
 * คืนค่า true เฉพาะการเรียก end_game ครั้งแรกของแมตช์ที่กำลังเล่นอยู่เท่านั้น
 */
export function tryClaimMatchEnd(roomCode: string): boolean {
  const meta = roomMeta.get(roomCode);
  if (!meta || !meta.started || meta.matchEnded) return false;
  meta.matchEnded = true;
  return true;
}

/** ดึงรายชื่อ UserInfo ในห้องโดยเรียงลำดับให้ Host อยู่ตำแหน่งแรกเสมอ */
export function getOrderedRoomUsers(roomCode: string): UserInfo[] {
  const meta = roomMeta.get(roomCode);
  const roomUserIds = rooms.get(roomCode);
  if (!roomUserIds) return [];
  const sortedIds = Array.from(roomUserIds).sort((a, b) => {
    if (!meta) return 0;
    const aIsHost = a === meta.hostSocketId ? 0 : 1;
    const bIsHost = b === meta.hostSocketId ? 0 : 1;
    return aIsHost - bIsHost;
  });
  return sortedIds.map((id) => users.get(id)).filter((u): u is UserInfo => Boolean(u));
}

/** ดึง Metadata ของห้อง */
export function getRoomMeta(roomCode: string) {
  return roomMeta.get(roomCode);
}

/** ตรวจสอบว่า socketId เป็น Host ของห้องหรือไม่ */
export function isRoomHost(roomCode: string, socketId: string): boolean {
  const meta = roomMeta.get(roomCode);
  return !!meta && meta.hostSocketId === socketId;
}

/** อัปเดตค่าตั้งค่าห้องบางส่วนและคืนค่าใหม่ */
export function updateRoomSettings(roomCode: string, partial: Partial<RoomSettings>): RoomSettings | null {
  const meta = roomMeta.get(roomCode);
  if (!meta) return null;
  meta.settings = { ...meta.settings, ...partial };
  return { ...meta.settings };
}

/** บันทึกข้อมูลความก้าวหน้าและสิทธิ์ Admin ของ Host ประจำห้อง */
export function setHostProgression(roomCode: string, clearedStages: string[], isAdmin: boolean) {
  const meta = roomMeta.get(roomCode);
  if (!meta) return;
  meta.hostClearedStages = [...clearedStages];
  meta.hostIsAdmin = isAdmin;
}

/** สลับหรือกำหนดสถานะความพร้อมของผู้เล่นในหน้า Stage Prep */
export function togglePrepReady(
  roomCode: string,
  username: string,
  ready?: boolean
): { prepReady: string[]; isReady: boolean } {
  const meta = roomMeta.get(roomCode);
  if (!meta) return { prepReady: [], isReady: false };

  const shouldBeReady = ready !== undefined ? ready : !meta.prepReadyUsers.has(username);
  if (shouldBeReady) {
    meta.prepReadyUsers.add(username);
  } else {
    meta.prepReadyUsers.delete(username);
  }
  return {
    prepReady: Array.from(meta.prepReadyUsers),
    isReady: shouldBeReady,
  };
}

/** ล้างสถานะความพร้อมในหน้า Stage Prep */
export function clearPrepReady(roomCode: string) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.prepReadyUsers.clear();
}

/** สร้าง Payload สถานะห้องสำหรับส่งให้ผู้เล่นผ่าน Socket */
export function getRoomStatePayload(roomCode: string) {
  const meta = roomMeta.get(roomCode);
  if (!meta) return null;
  return {
    settings: { ...meta.settings },
    hostClearedStages: [...meta.hostClearedStages],
    hostIsAdmin: meta.hostIsAdmin,
    prepReady: Array.from(meta.prepReadyUsers),
  };
}

/** เปลี่ยนสถานะ Public/Private ของห้อง (อนุญาตเฉพาะ Host เท่านั้น) */
export function setRoomPublic(roomCode: string, socketId: string, isPublic: boolean): boolean | null {
  const meta = roomMeta.get(roomCode);
  if (!meta || meta.hostSocketId !== socketId) return null;
  meta.isPublic = isPublic;
  return meta.isPublic;
}

/** อัปเดตสถานะว่าห้องได้เริ่มเล่นเกมแล้วหรือไม่ */
export function setRoomStarted(roomCode: string, started: boolean) {
  const meta = roomMeta.get(roomCode);
  if (meta) meta.started = started;
}

/** ตรวจสอบว่าห้องมีผู้เล่นเต็มแล้วหรือไม่ (นับรวมผู้เล่นที่กำลังรอ Rejoin ชั่วคราวด้วย) */
export function isRoomFull(roomCode: string) {
  const activeCount = rooms.get(roomCode)?.size ?? 0;
  const reservedCount = roomMeta.get(roomCode)?.disconnectedSlots.size ?? 0;
  return activeCount + reservedCount >= MAX_PLAYERS_PER_ROOM;
}

/** ดึงรายชื่อห้องสาธารณะที่ยังว่างและยังไม่เริ่มเกม */
export function getPublicRooms() {
  const list: { code: string; host: string; players: number }[] = [];
  for (const [code, meta] of roomMeta) {
    const players = (rooms.get(code)?.size ?? 0) + meta.disconnectedSlots.size;
    if (meta.isPublic && !meta.started && !meta.inStageSelect && players >= 1 && players < MAX_PLAYERS_PER_ROOM) {
      list.push({ code, host: meta.hostName, players });
    }
  }
  return list;
}

/** ถอด Socket ออกจาก Map ชั่วคราวโดยยังไม่ทำลายห้อง (สำหรับ Grace-Period Rejoin) */
export function detachSocketOnly(socketId: string): UserInfo | null {
  const user = users.get(socketId);
  if (!user) return null;
  rooms.get(user.roomCode)?.delete(socketId);
  users.delete(socketId);
  return user;
}

/** บันทึกผู้ใช้เข้าห้องในระบบ Memory Map */
export function addUserToRoom(socketId: string, user: UserInfo) {
  users.set(socketId, user);
  if (!rooms.has(user.roomCode)) {
    rooms.set(user.roomCode, new Set());
  }
  rooms.get(user.roomCode)!.add(socketId);
}

/** นำผู้ใช้ออกจากห้อง และล้างข้อมูลห้องหากไม่มีผู้เล่นเหลืออยู่ */
export function removeUserFromRoom(socketId: string) {
  const user = users.get(socketId);
  if (!user) return null;

  const roomUsers = rooms.get(user.roomCode);
  if (roomUsers) {
    roomUsers.delete(socketId);
    if (roomUsers.size === 0) {
      clearDisconnectedSlots(user.roomCode);
      rooms.delete(user.roomCode);
      roomMeta.delete(user.roomCode);
    }
  }
  users.delete(socketId);
  return user;
}

/** ดึงข้อมูล UserInfo จาก socketId */
export function getUser(socketId: string) {
  return users.get(socketId);
}

/** ดึง Set ของ socketId ทั้งหมดในห้อง */
export function getRoomUsers(roomCode: string) {
  return rooms.get(roomCode);
}

/** ตรวจสอบว่าห้องมีอยู่หรือไม่ */
export function hasRoom(roomCode: string) {
  return rooms.has(roomCode);
}

/** ดึงรายชื่อ Username ของผู้เล่นทั้งหมดในห้อง */
export function getPlayerNamesInRoom(roomCode: string): string[] {
  const roomUserIds = rooms.get(roomCode);
  if (!roomUserIds) return [];
  return Array.from(roomUserIds)
    .map((id) => users.get(id))
    .filter(Boolean)
    .map((u) => u!.username);
}

/** ตรวจสอบว่าห้องว่างหรือไม่ */
export function isRoomEmpty(roomCode: string) {
  const roomUsers = rooms.get(roomCode);
  return !roomUsers || roomUsers.size === 0;
}
