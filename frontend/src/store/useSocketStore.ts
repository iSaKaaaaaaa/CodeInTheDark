import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { io, Socket } from 'socket.io-client';
import axios from 'axios';
import { DUNGEON_TIME, SWAP_TIME } from '../constants/game';
import { DEFAULT_ROOM_SETTINGS, type RoomSettings } from '../config/stages';
import type { MapData } from '../types/game';

export type ScreenState =
  | 'landing'
  | 'login'
  | 'set_username'
  | 'select'
  | 'create'
  | 'join'
  | 'stage_select'
  | 'game';

/**
 * คำนวณ URL ของ Backend Server ตามสภาพแวดล้อมที่รันอยู่:
 * - อิงจาก VITE_BACKEND_URL ใน .env ก่อนเป็นอันดับแรก
 * - ตรวจสอบ localhost / 127.0.0.1 -> http://localhost:3000
 * - รองรับ VS Code / GitHub Codespaces Port Forwarding (-5173/-5174/-5175 -> -3000)
 * - ค่าเริ่มต้นสำหรับ Production บน Fly.io
 */
export const getBackendUrl = () => {
  if (import.meta.env.VITE_BACKEND_URL) {
    return import.meta.env.VITE_BACKEND_URL;
  }
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname;

    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://localhost:3000';
    }

    // ตรวจสอบ Port Forwarding ของ Codespaces หรือ Cloud Editor
    if (hostname.includes('-5173') || hostname.includes('-5174') || hostname.includes('-5175')) {
      return `https://${hostname.replace(/-517[3-5]/, '-3000')}`;
    }
  }

  return 'https://codeinthedark-backend.fly.dev';
};

interface RoomStatePayload {
  settings: RoomSettings;
  hostClearedStages: string[];
  hostIsAdmin: boolean;
  prepReady?: string[];
}

export interface PrepChatMessage {
  sender: string;
  text: string;
  timestamp: string;
}

export interface RejoinSnapshot {
  playerX: number;
  playerY: number;
  direction: 'up' | 'right' | 'down' | 'left';
  blocksLeft: number;
  availableQuota: number;
  dungeonTimeLeft: number;
  swapTimeLeft: number;
  workspaceXml: string;
  isWin: boolean;
  isLose: boolean;
  loseReason: 'blocks' | 'time' | null;
  executionError: string | null;
  chatHistory?: { sender: string; text: string; timestamp?: string }[];
  ts?: number;
}

/**
 * โครงสร้าง State และ Actions ของ Zustand Store:
 * จัดการสถานะการเชื่อมต่อ Socket.IO, ข้อมูลผู้ใช้, ห้องเกม, การเลือกด่าน, แผนที่ และการตั้งค่าเสียง
 */
interface SocketState {
  socket: Socket | null;
  userId: string | null;
  sessionId: string | null;
  username: string;
  email: string | null;
  avatarUrl: string | null;
  coins: number;
  isAdmin: boolean;
  clearedStages: string[];
  roomCode: string;
  role: 'driver' | 'navigator' | null;
  currentScreen: ScreenState;
  players: { username: string; role: string }[];
  isPublic: boolean;
  roomSettings: RoomSettings;
  hostClearedStages: string[];
  hostIsAdmin: boolean;
  isStagePrepOpen: boolean;
  prepReady: string[];
  prepChatMessages: PrepChatMessage[];
  mapData: MapData | null;
  rejoinSnapshot: RejoinSnapshot | null;
  partnerReconnecting: { username: string; timeoutSec: number } | null;
  dungeonTimeLeft: number;
  swapTimeLeft: number;
  joinError: string | null;
  isLeavingSocket: boolean;
  isMuted: boolean;
  volume: number;

  setScreen: (screen: ScreenState) => void;
  setRoomVisibility: (isPublic: boolean) => void;
  setRole: (role: 'driver' | 'navigator') => void;

  initSocket: () => void;
  loginWithGoogle: (payload: string | { credential?: string; accessToken?: string }) => Promise<void>;
  submitUsername: (username: string) => Promise<void>;
  createRoom: () => void;
  joinRoom: (roomCode: string) => void;
  leaveRoom: () => void;
  leaveStage: () => void;
  openStageSelect: () => void;
  selectStage: (stageId: string) => void;
  setAdminOverride: (enabled: boolean) => void;
  openStagePrep: () => void;
  closeStagePrep: () => void;
  togglePrepReady: (ready?: boolean) => void;
  swapInitialRoles: () => void;
  sendPrepChat: (text: string) => void;
  returnToStageSelect: () => void;
  startGame: (stageId?: string) => void;
  reconnect: () => void;
  disconnect: () => void;
  setDungeonTimeLeft: (time: number | ((prev: number) => number)) => void;
  setSwapTimeLeft: (time: number | ((prev: number) => number)) => void;
  setJoinError: (error: string | null) => void;
  toggleMute: () => void;
  setVolume: (volume: number) => void;
}

type StoreGet = () => SocketState;
type StoreSet = (
  partial: Partial<SocketState> | ((state: SocketState) => Partial<SocketState>)
) => void;

function createAuthenticatedSocket(get: StoreGet): Socket {
  const backendUrl = getBackendUrl();
  const { userId, sessionId } = get();
  return io(backendUrl, {
    auth: { userId, sessionId },
    transports: ['websocket', 'polling'],
  });
}

function attachRoomListeners(
  socket: Socket,
  get: StoreGet,
  set: StoreSet,
  mode: 'create' | 'join' | 'reconnect'
) {
  const deriveIsHost = () => {
    const { players, username, role } = get();
    if (players.length > 0) {
      return players[0].username === username;
    }
    return role === 'driver';
  };

  socket.on('force_logout', (data: { reason?: string }) => {
    get().disconnect();
    alert(data?.reason || 'This account was signed in on another device.');
  });

  socket.on('room_users', (users: { username: string; role: string }[]) => {
    set((state) => ({
      players: users,
      currentScreen: state.currentScreen === 'join' ? 'create' : state.currentScreen,
    }));
  });

  socket.on('room_visibility', (data: { isPublic: boolean }) => {
    set({ isPublic: data.isPublic });
  });

  socket.on('room_state', (data: RoomStatePayload) => {
    if (!data) return;
    set({
      roomSettings: data.settings,
      hostClearedStages: Array.isArray(data.hostClearedStages) ? data.hostClearedStages : [],
      hostIsAdmin: !!data.hostIsAdmin,
      prepReady: Array.isArray(data.prepReady) ? data.prepReady : [],
    });
  });

  socket.on('stage_select_opened', (data: RoomStatePayload) => {
    set({
      currentScreen: 'stage_select',
      isStagePrepOpen: false,
      prepReady: [],
      roomSettings: data.settings,
      hostClearedStages: Array.isArray(data.hostClearedStages) ? data.hostClearedStages : [],
      hostIsAdmin: !!data.hostIsAdmin,
    });
  });

  socket.on('stage_selected', (data: { settings: RoomSettings }) => {
    set({ roomSettings: data.settings });
  });

  socket.on('room_settings_updated', (data: { settings: RoomSettings }) => {
    set({ roomSettings: data.settings });
  });

  socket.on('stage_prep_opened', (data: { settings?: RoomSettings; prepReady?: string[] }) => {
    set((state) => ({
      isStagePrepOpen: true,
      roomSettings: data.settings ?? state.roomSettings,
      prepReady: Array.isArray(data.prepReady) ? data.prepReady : [],
      prepChatMessages: [],
    }));
  });

  socket.on('stage_prep_closed', () => {
    set({ isStagePrepOpen: false, prepReady: [], prepChatMessages: [] });
  });

  socket.on('prep_ready_updated', (data: { prepReady?: string[] }) => {
    set({ prepReady: Array.isArray(data.prepReady) ? data.prepReady : [] });
  });

  socket.on('prep_chat_message', (msg: PrepChatMessage) => {
    if (!msg || typeof msg.text !== 'string') return;
    set((state) => ({
      prepChatMessages: [...state.prepChatMessages, msg].slice(-60),
    }));
  });

  socket.on('return_to_stage_select', (data?: Partial<RoomStatePayload> | null) => {
    const isHost = deriveIsHost();
    set((state) => ({
      currentScreen: 'stage_select',
      mapData: null,
      rejoinSnapshot: null,
      partnerReconnecting: null,
      isStagePrepOpen: false,
      prepReady: Array.isArray(data?.prepReady) ? data.prepReady : [],
      prepChatMessages: [],
      role: isHost ? 'driver' : 'navigator',
      roomSettings: data?.settings ?? state.roomSettings,
      hostClearedStages: Array.isArray(data?.hostClearedStages)
        ? data.hostClearedStages
        : state.hostClearedStages,
      hostIsAdmin: typeof data?.hostIsAdmin === 'boolean' ? data.hostIsAdmin : state.hostIsAdmin,
    }));
  });

  socket.on('rejoin_lobby', (data?: RoomStatePayload | null) => {
    const isHost = deriveIsHost();
    set((state) => ({
      currentScreen: 'create',
      role: isHost ? 'driver' : 'navigator',
      mapData: null,
      rejoinSnapshot: null,
      partnerReconnecting: null,
      isStagePrepOpen: false,
      prepReady: [],
      prepChatMessages: [],
      roomSettings: data?.settings ?? state.roomSettings,
      hostClearedStages: Array.isArray(data?.hostClearedStages)
        ? data.hostClearedStages
        : state.hostClearedStages,
      hostIsAdmin: typeof data?.hostIsAdmin === 'boolean' ? data.hostIsAdmin : state.hostIsAdmin,
    }));
  });

  socket.on('partner_reconnecting', (data: { username: string; timeoutSec?: number }) => {
    set({
      partnerReconnecting: {
        username: data?.username || 'Partner',
        timeoutSec: data?.timeoutSec ?? 15,
      },
    });
  });

  socket.on('partner_reconnected', () => {
    set({ partnerReconnecting: null });
  });

  socket.on(
    'rejoin_game',
    (data: {
      mapData: MapData;
      liveState?: RejoinSnapshot | null;
      role: 'driver' | 'navigator';
      chatHistory?: { sender: string; text: string; timestamp?: string }[];
      settings?: RoomSettings;
      hostClearedStages?: string[];
      hostIsAdmin?: boolean;
      players?: { username: string; role: string }[];
    }) => {
      set((state) => ({
        currentScreen: 'game',
        mapData: data.mapData,
        role: data.role,
        players: Array.isArray(data.players) ? data.players : state.players,
        roomSettings: data.settings ?? state.roomSettings,
        hostClearedStages: Array.isArray(data.hostClearedStages)
          ? data.hostClearedStages
          : state.hostClearedStages,
        hostIsAdmin: typeof data.hostIsAdmin === 'boolean' ? data.hostIsAdmin : state.hostIsAdmin,
        isStagePrepOpen: false,
        prepReady: [],
        prepChatMessages: [],
        partnerReconnecting: null,
        dungeonTimeLeft: data.liveState?.dungeonTimeLeft ?? data.mapData.dungeonTime ?? DUNGEON_TIME,
        swapTimeLeft: data.liveState?.swapTimeLeft ?? data.mapData.swapTime ?? SWAP_TIME,
        rejoinSnapshot: data.liveState
          ? { ...data.liveState, chatHistory: data.chatHistory || [], ts: Date.now() }
          : {
              playerX: data.mapData.start.x,
              playerY: data.mapData.start.y,
              direction: 'up',
              blocksLeft: data.mapData.maxBlocks ?? 50,
              availableQuota: data.mapData.maxBlocks ?? 50,
              dungeonTimeLeft: data.mapData.dungeonTime ?? DUNGEON_TIME,
              swapTimeLeft: data.mapData.swapTime ?? SWAP_TIME,
              workspaceXml: '<xml></xml>',
              isWin: false,
              isLose: false,
              loseReason: null,
              executionError: null,
              chatHistory: data.chatHistory || [],
              ts: Date.now(),
            },
      }));
    }
  );

  socket.on('return_to_lobby', () => {
    const isHost = deriveIsHost();
    set({
      currentScreen: 'create',
      role: isHost ? 'driver' : 'navigator',
      mapData: null,
      rejoinSnapshot: null,
      partnerReconnecting: null,
      isStagePrepOpen: false,
      prepReady: [],
      prepChatMessages: [],
    });
  });

  socket.on('coins_updated', (data: { coins: number; clearedStages?: string[] }) => {
    set((state) => ({
      coins: data.coins,
      clearedStages: Array.isArray(data.clearedStages) ? data.clearedStages : state.clearedStages,
    }));
  });

  socket.on('progression_updated', (data: { coins?: number; clearedStages?: string[] }) => {
    set((state) => ({
      coins: typeof data.coins === 'number' ? data.coins : state.coins,
      clearedStages: Array.isArray(data.clearedStages) ? data.clearedStages : state.clearedStages,
    }));
  });

  socket.on('start_game', (mapData: MapData) => {
    const isHost = deriveIsHost();
    const hostRole = mapData.hostInitialRole ?? get().roomSettings.hostInitialRole ?? 'driver';
    const assignedRole = isHost ? hostRole : hostRole === 'driver' ? 'navigator' : 'driver';
    set({
      currentScreen: 'game',
      isStagePrepOpen: false,
      prepReady: [],
      prepChatMessages: [],
      rejoinSnapshot: null,
      partnerReconnecting: null,
      mapData,
      dungeonTimeLeft: mapData.dungeonTime || DUNGEON_TIME,
      swapTimeLeft: mapData.swapTime || SWAP_TIME,
      role: assignedRole,
    });
  });

  socket.on('room_destroyed', (data: { reason: string }) => {
    socket.disconnect();
    set({
      socket: null,
      roomCode: '',
      role: null,
      players: [],
      isPublic: false,
      currentScreen: 'select',
      mapData: null,
      rejoinSnapshot: null,
      partnerReconnecting: null,
      roomSettings: { ...DEFAULT_ROOM_SETTINGS },
      hostClearedStages: [],
      hostIsAdmin: false,
      isStagePrepOpen: false,
      prepReady: [],
      prepChatMessages: [],
    });
    alert(data.reason || 'Your partner has disconnected.');
  });

  socket.on('join_error', (msg: string) => {
    socket.disconnect();
    if (mode === 'join') {
      set({
        socket: null,
        roomCode: '',
        role: null,
        players: [],
        isPublic: false,
        joinError: msg,
        currentScreen: 'join',
      });
    } else {
      set({
        socket: null,
        roomCode: '',
        role: null,
        players: [],
        isPublic: false,
        mapData: null,
        rejoinSnapshot: null,
        partnerReconnecting: null,
        roomSettings: { ...DEFAULT_ROOM_SETTINGS },
        hostClearedStages: [],
        hostIsAdmin: false,
        isStagePrepOpen: false,
        prepReady: [],
        prepChatMessages: [],
        currentScreen: get().userId ? 'select' : 'landing',
      });
    }
  });
}

/**
 * Zustand Store กลางของเกม (useSocketStore):
 * บันทึกสถานะสำคัญลงใน sessionStorage ผ่าน persist middleware
 * ช่วยให้ผู้เล่นสามารถรีเฟรชหน้าจอแล้วกลับเข้าห้องเดิมได้โดยอัตโนมัติ
 */
export const useSocketStore = create<SocketState>()(
  persist(
    (set, get) => ({
      socket: null,
      userId: null,
      sessionId: null,
      username: '',
      email: null,
      avatarUrl: null,
      coins: 0,
      isAdmin: false,
      clearedStages: [],
      roomCode: '',
      role: null,
      currentScreen: 'landing',
      players: [],
      isPublic: false,
      roomSettings: { ...DEFAULT_ROOM_SETTINGS },
      hostClearedStages: [],
      hostIsAdmin: false,
      isStagePrepOpen: false,
      prepReady: [],
      prepChatMessages: [],
      mapData: null,
      rejoinSnapshot: null,
      partnerReconnecting: null,
      dungeonTimeLeft: DUNGEON_TIME,
      swapTimeLeft: SWAP_TIME,
      joinError: null,
      isLeavingSocket: false,
      isMuted: false,
      volume: 15,

      setScreen: (screen) => set({ currentScreen: screen }),
      // ส่งคำขอเปลี่ยนสถานะห้องสาธารณะ/ส่วนตัวไปยัง Server
      setRoomVisibility: (isPublic) => {
        get().socket?.emit('set_room_visibility', { isPublic });
      },
      setDungeonTimeLeft: (time) =>
        set((state) => ({
          dungeonTimeLeft: typeof time === 'function' ? time(state.dungeonTimeLeft) : time,
        })),
      setSwapTimeLeft: (time) =>
        set((state) => ({
          swapTimeLeft: typeof time === 'function' ? time(state.swapTimeLeft) : time,
        })),
      setJoinError: (error) => set({ joinError: error }),
      toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),
      setVolume: (volume) => set({ volume }),

      // ยืนยัน Token Google OAuth กับ Backend API
      loginWithGoogle: async (payload: string | { credential?: string; accessToken?: string }) => {
        try {
          const backendUrl = getBackendUrl();
          let body: { credential?: string; accessToken?: string };
          if (typeof payload === 'string') {
            if (payload.split('.').length === 3) {
              body = { credential: payload };
            } else {
              body = { accessToken: payload };
            }
          } else {
            body = payload;
          }
          const response = await axios.post(`${backendUrl}/api/auth/google`, body);
          const user = response.data;

          set({
            userId: user._id,
            sessionId: user.sessionId || null,
            username: user.username || '',
            email: user.email,
            avatarUrl: user.avatarUrl || null,
            coins: user.coins || 0,
            isAdmin: !!user.isAdmin,
            clearedStages: Array.isArray(user.clearedStages) ? user.clearedStages : [],
            currentScreen: user.username ? 'select' : 'set_username',
          });
        } catch (error) {
          console.error('Google login failed:', error);
          throw error;
        }
      },

      // บันทึกชื่อผู้ใช้ใหม่สำหรับผู้เล่นที่เข้าใช้งานครั้งแรก
      submitUsername: async (username: string) => {
        try {
          const { userId } = get();
          if (!userId) throw new Error('Not logged in');

          const backendUrl = getBackendUrl();
          const response = await axios.post(`${backendUrl}/api/auth/username`, { userId, username });

          if (response.data.success) {
            set({
              username: response.data.username,
              currentScreen: 'select',
            });
          }
        } catch (error: unknown) {
          console.error('Submit username failed:', error);
          if (axios.isAxiosError(error) && error.response?.data?.error) {
            throw new Error(String(error.response.data.error), { cause: error });
          }
          throw error;
        }
      },

      // สร้างห้องเล่นใหม่ สุ่มรหัส 6 หลัก และเชื่อมต่อ Socket.IO ในฐานะ Host (Driver)
      createRoom: () => {
        const generatedCode = Math.floor(100000 + Math.random() * 900000).toString();

        const oldSocket = get().socket;
        if (oldSocket) {
          oldSocket.removeAllListeners();
          oldSocket.disconnect();
        }

        const socket = createAuthenticatedSocket(get);
        attachRoomListeners(socket, get, set, 'create');

        let joinedInitially = false;
        socket.on('connect', () => {
          const state = get();
          if (!state.roomCode || !state.username) return;
          if (!joinedInitially) {
            joinedInitially = true;
            socket.emit('join_room', {
              roomCode: state.roomCode,
              role: 'driver',
              username: state.username,
            });
            set({ currentScreen: 'create' });
          } else {
            socket.emit('join_room', {
              roomCode: state.roomCode,
              role: state.role || 'driver',
              username: state.username,
              isReconnect: true,
            });
          }
        });

        set({
          socket,
          roomCode: generatedCode,
          role: 'driver',
          players: [],
          isPublic: false,
          roomSettings: { ...DEFAULT_ROOM_SETTINGS },
          hostClearedStages: [],
          hostIsAdmin: false,
          isStagePrepOpen: false,
          prepReady: [],
          prepChatMessages: [],
          rejoinSnapshot: null,
          partnerReconnecting: null,
          isLeavingSocket: false,
        });
      },

      // เข้าร่วมห้องเล่นที่มีอยู่แล้วด้วยรหัส 6 หลัก ในฐานะ Guest (Navigator)
      joinRoom: (roomCode) => {
        set({ joinError: null, isLeavingSocket: false });
        const oldSocket = get().socket;
        if (oldSocket) {
          oldSocket.removeAllListeners();
          oldSocket.disconnect();
        }

        const socket = createAuthenticatedSocket(get);
        attachRoomListeners(socket, get, set, 'join');

        let joinedInitially = false;
        socket.on('connect', () => {
          const state = get();
          if (!state.roomCode || !state.username) return;
          if (!joinedInitially) {
            joinedInitially = true;
            socket.emit('join_room', { roomCode: state.roomCode, role: 'navigator', username: state.username });
          } else {
            socket.emit('join_room', {
              roomCode: state.roomCode,
              role: state.role || 'navigator',
              username: state.username,
              isReconnect: true,
            });
          }
        });

        set({
          socket,
          roomCode,
          role: 'navigator',
          players: [],
          isPublic: false,
          roomSettings: { ...DEFAULT_ROOM_SETTINGS },
          hostClearedStages: [],
          hostIsAdmin: false,
          isStagePrepOpen: false,
          prepReady: [],
          prepChatMessages: [],
        });
      },

      // เปิดหน้าเลือกด่านสำหรับทุกคนในห้อง (เฉพาะ Host)
      openStageSelect: () => {
        get().socket?.emit('open_stage_select');
      },

      // เลือกด่านบนแผนที่ (เฉพาะ Host)
      selectStage: (stageId: string) => {
        get().socket?.emit('select_stage', { stageId });
      },

      // เปิด/ปิด Admin Mode สำหรับปลดล็อกทุกด่านในห้อง (เฉพาะ Host ที่มีสิทธิ์ isAdmin)
      setAdminOverride: (enabled: boolean) => {
        get().socket?.emit('update_room_settings', { adminOverride: enabled });
      },

      // เปิด Modal เตรียมตัวก่อนเริ่มด่าน (เฉพาะ Host)
      openStagePrep: () => {
        get().socket?.emit('open_stage_prep');
      },

      // ปิด Modal เตรียมตัวก่อนเริ่มด่าน (เฉพาะ Host)
      closeStagePrep: () => {
        get().socket?.emit('close_stage_prep');
      },

      // สลับสถานะพร้อมในหน้า Stage Prep
      togglePrepReady: (ready?: boolean) => {
        get().socket?.emit('toggle_prep_ready', ready === undefined ? {} : { ready });
      },

      // สลับบทบาทเริ่มต้นระหว่าง Host และ Partner ก่อนกดเริ่มด่าน (เฉพาะ Host)
      swapInitialRoles: () => {
        const current = get().roomSettings.hostInitialRole ?? 'driver';
        const nextRole = current === 'driver' ? 'navigator' : 'driver';
        get().socket?.emit('update_room_settings', { hostInitialRole: nextRole });
      },

      // ส่งข้อความในแชตขนาดเล็กของหน้าเตรียมสเตจ
      sendPrepChat: (text: string) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        get().socket?.emit('prep_chat_message', { text: trimmed });
      },

      // กลับสู่หน้าเลือกด่านของห้อง (ทั้ง Host และ Partner กด Leave Stage เพื่อกลับหน้าเลือกด่านได้)
      returnToStageSelect: () => {
        const { socket } = get();
        if (!socket || !socket.connected) {
          get().leaveRoom();
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            get().leaveRoom();
          }
        }, 2500);
        socket.emit('return_to_stage_select', () => {
          settled = true;
          clearTimeout(timer);
        });
      },

      // สั่งเริ่มเกม (เฉพาะ Host)
      startGame: (stageId?: string) => {
        const { socket, roomCode } = get();
        if (socket && roomCode) {
          if (typeof stageId === 'string' && stageId.length > 0) {
            socket.emit('start_game', { stageId });
          } else {
            socket.emit('start_game');
          }
        }
      },

      // ออกจากห้องรอและกลับสู่หน้าเลือกโหมด (หน่วง initSocket จนกว่า explicit_leave_room จะส่งเสร็จ)
      leaveRoom: () => {
        const { socket } = get();
        let hasPendingLeave = false;
        if (socket) {
          hasPendingLeave = socket.connected;
          const finalize = () => {
            socket.removeAllListeners();
            socket.disconnect();
            set({ isLeavingSocket: false });
          };
          if (socket.connected) {
            socket.off('room_destroyed');
            socket.off('partner_reconnecting');
            socket.emit('explicit_leave_room', finalize);
            setTimeout(finalize, 1200);
          } else {
            finalize();
          }
        }
        set({
          socket: null,
          isLeavingSocket: hasPendingLeave,
          roomCode: '',
          role: null,
          currentScreen: 'select',
          players: [],
          isPublic: false,
          roomSettings: { ...DEFAULT_ROOM_SETTINGS },
          hostClearedStages: [],
          hostIsAdmin: false,
          isStagePrepOpen: false,
          prepReady: [],
          prepChatMessages: [],
          mapData: null,
          rejoinSnapshot: null,
          partnerReconnecting: null,
        });
      },

      // ส่งสัญญาณขอออกจากหน้าเลือกด่านเพื่อกลับสู่ Lobby รอเล่นใหม่
      leaveStage: () => {
        const { socket } = get();
        if (!socket || !socket.connected) {
          get().leaveRoom();
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            get().leaveRoom();
          }
        }, 2500);
        socket.emit('return_to_lobby', () => {
          settled = true;
          clearTimeout(timer);
        });
      },

      setRole: (role) => {
        set({ role });
      },

      // ออกจากระบบ ล้างการเชื่อมต่อและกลับสู่หน้า Landing Page
      disconnect: () => {
        const { socket } = get();
        if (socket) {
          const finalize = () => {
            socket.removeAllListeners();
            socket.disconnect();
          };
          if (socket.connected) {
            socket.emit('explicit_leave_room', finalize);
            setTimeout(finalize, 1200);
          } else {
            finalize();
          }
        }
        set({
          socket: null,
          isLeavingSocket: false,
          userId: null,
          sessionId: null,
          username: '',
          email: null,
          avatarUrl: null,
          coins: 0,
          isAdmin: false,
          clearedStages: [],
          roomCode: '',
          role: null,
          currentScreen: 'landing',
          players: [],
          isPublic: false,
          roomSettings: { ...DEFAULT_ROOM_SETTINGS },
          hostClearedStages: [],
          hostIsAdmin: false,
          isStagePrepOpen: false,
          prepReady: [],
          prepChatMessages: [],
          mapData: null,
          rejoinSnapshot: null,
          partnerReconnecting: null,
        });
        sessionStorage.removeItem('codeinthedark-storage');
      },

      // เชื่อมต่อ Socket ไว้รับ Event ระบบ (เช่น โดนเตะเมื่อล็อกอินซ้อน) ขณะอยู่นอกห้อง
      initSocket: () => {
        const { userId, sessionId, socket, isLeavingSocket } = get();
        if (!userId || !sessionId || socket || isLeavingSocket) return;

        const newSocket = createAuthenticatedSocket(get);

        newSocket.on('force_logout', (data: { reason?: string }) => {
          get().disconnect();
          alert(data?.reason || 'This account was signed in on another device.');
        });

        set({ socket: newSocket });
      },

      // เชื่อมต่อห้องเดิมใหม่อัตโนมัติเมื่อผู้ใช้รีเฟรชหน้าเว็บหรือ Socket หลุดชั่วคราว
      reconnect: () => {
        const { username, roomCode, role, socket, isLeavingSocket } = get();
        if (!username || !roomCode || !role || socket || isLeavingSocket) return;

        const newSocket = createAuthenticatedSocket(get);
        attachRoomListeners(newSocket, get, set, 'reconnect');

        newSocket.on('connect', () => {
          const current = get();
          if (current.roomCode && current.username && current.role) {
            newSocket.emit('join_room', {
              roomCode: current.roomCode,
              role: current.role,
              username: current.username,
              isReconnect: true,
            });
          }
        });

        set({ socket: newSocket });
      },
    }),
    {
      name: 'codeinthedark-storage',
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        userId: state.userId,
        sessionId: state.sessionId,
        username: state.username,
        email: state.email,
        avatarUrl: state.avatarUrl,
        coins: state.coins,
        isAdmin: state.isAdmin,
        clearedStages: state.clearedStages,
        roomCode: state.roomCode,
        role: state.role,
        currentScreen: state.currentScreen,
        roomSettings: state.roomSettings,
        hostClearedStages: state.hostClearedStages,
        hostIsAdmin: state.hostIsAdmin,
        mapData: state.mapData,
        dungeonTimeLeft: state.dungeonTimeLeft,
        swapTimeLeft: state.swapTimeLeft,
        isMuted: state.isMuted,
        volume: state.volume,
      }),
    }
  )
);
