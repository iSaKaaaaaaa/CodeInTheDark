export type SwapMode = 'auto' | 'custom' | 'role_focus' | 'fixed';

/** การตั้งค่าห้องสำหรับเลือกด่านและโหมดสลับบทบาท */
export interface RoomSettings {
  selectedStageId: string;
  swapMode: SwapMode;
  customSwapTime: number;
  hostInitialRole: 'driver' | 'navigator';
  adminOverride: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  selectedStageId: '1-1',
  swapMode: 'auto',
  customSwapTime: 120,
  hostInitialRole: 'driver',
  adminOverride: false,
};

/** ข้อมูลสเปกของแต่ละด่าน (Static Level Design Specs) */
export interface StageConfig {
  id: string;
  part: number;
  name: string;
  isTutorial: boolean;
  playableSize: number;
  physicalSize: number;
  newestProbability: number;
  braidRatio: number;
  goalDistRange: [number, number];
  trapsEnabled: boolean;
  numTraps: number;
  numRocks: number;
  numSpikes: number;
  maxBlocks: number;
  dungeonTime: number;
  defaultSwapTime: number;
  fogRadius: number;
  lives: number;
  unlockOrder: number;
  implementedInBuild: boolean;
}

export const STAGES: StageConfig[] = [
  // Part 1: Awakening in the Tomb (9x9 playable, 11x11 physical, no traps)
  {
    id: '1-1',
    part: 1,
    name: 'Tomb Entrance',
    isTutorial: true,
    playableSize: 9,
    physicalSize: 11,
    newestProbability: 0.80,
    braidRatio: 0,
    goalDistRange: [7, 10],
    trapsEnabled: false,
    numTraps: 0,
    numRocks: 0,
    numSpikes: 0,
    maxBlocks: 40,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 5,
    lives: 2,
    unlockOrder: 1,
    implementedInBuild: true,
  },
  {
    id: '1-2',
    part: 1,
    name: 'First Maze',
    isTutorial: false,
    playableSize: 9,
    physicalSize: 11,
    newestProbability: 0.72,
    braidRatio: 0,
    goalDistRange: [8, 12],
    trapsEnabled: false,
    numTraps: 0,
    numRocks: 0,
    numSpikes: 0,
    maxBlocks: 38,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 5,
    lives: 2,
    unlockOrder: 2,
    implementedInBuild: true,
  },

  // Part 2: Trap & Shortcut Trials (13x13 playable, 15x15 physical)
  {
    id: '2-1',
    part: 2,
    name: 'Trap Corridor',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.68,
    braidRatio: 0.25,
    goalDistRange: [11, 15],
    trapsEnabled: true,
    numTraps: 2,
    numRocks: 2,
    numSpikes: 2,
    maxBlocks: 50,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 5,
    lives: 2,
    unlockOrder: 3,
    implementedInBuild: true,
  },
  {
    id: '2-2',
    part: 2,
    name: 'Shortcut Dilemma',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.60,
    braidRatio: 0.35,
    goalDistRange: [12, 16],
    trapsEnabled: true,
    numTraps: 3,
    numRocks: 3,
    numSpikes: 3,
    maxBlocks: 48,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 5,
    lives: 2,
    unlockOrder: 4,
    implementedInBuild: true,
  },
  {
    id: '2-3',
    part: 2,
    name: 'Winding Sands',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.45,
    braidRatio: 0.40,
    goalDistRange: [13, 18],
    trapsEnabled: true,
    numTraps: 4,
    numRocks: 4,
    numSpikes: 4,
    maxBlocks: 45,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 5,
    lives: 2,
    unlockOrder: 5,
    implementedInBuild: true,
  },

  // Part 3: Upcoming (13x13 playable, fogRadius 4, lives 2)
  {
    id: '3-1',
    part: 3,
    name: 'Shadow Gallery I',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.50,
    braidRatio: 0.35,
    goalDistRange: [13, 18],
    trapsEnabled: true,
    numTraps: 4,
    numRocks: 4,
    numSpikes: 4,
    maxBlocks: 44,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 6,
    implementedInBuild: false,
  },
  {
    id: '3-2',
    part: 3,
    name: 'Shadow Gallery II',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.45,
    braidRatio: 0.40,
    goalDistRange: [13, 18],
    trapsEnabled: true,
    numTraps: 4,
    numRocks: 5,
    numSpikes: 4,
    maxBlocks: 42,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 7,
    implementedInBuild: false,
  },
  {
    id: '3-3',
    part: 3,
    name: 'Shadow Gallery III',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.40,
    braidRatio: 0.45,
    goalDistRange: [14, 19],
    trapsEnabled: true,
    numTraps: 5,
    numRocks: 5,
    numSpikes: 4,
    maxBlocks: 40,
    dungeonTime: 300,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 8,
    implementedInBuild: false,
  },

  // Part 4: Upcoming (13x13 playable, fogRadius 4, lives 2)
  {
    id: '4-1',
    part: 4,
    name: 'Cursed Catacombs I',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.40,
    braidRatio: 0.40,
    goalDistRange: [14, 19],
    trapsEnabled: true,
    numTraps: 5,
    numRocks: 5,
    numSpikes: 5,
    maxBlocks: 40,
    dungeonTime: 270,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 9,
    implementedInBuild: false,
  },
  {
    id: '4-2',
    part: 4,
    name: 'Cursed Catacombs II',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.35,
    braidRatio: 0.45,
    goalDistRange: [14, 20],
    trapsEnabled: true,
    numTraps: 5,
    numRocks: 5,
    numSpikes: 5,
    maxBlocks: 38,
    dungeonTime: 270,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 10,
    implementedInBuild: false,
  },
  {
    id: '4-3',
    part: 4,
    name: 'Cursed Catacombs III',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.30,
    braidRatio: 0.45,
    goalDistRange: [15, 20],
    trapsEnabled: true,
    numTraps: 6,
    numRocks: 5,
    numSpikes: 5,
    maxBlocks: 36,
    dungeonTime: 270,
    defaultSwapTime: 120,
    fogRadius: 4,
    lives: 2,
    unlockOrder: 11,
    implementedInBuild: false,
  },

  // Part 5: Upcoming (13x13 playable, fogRadius 3, defaultSwapTime 90, lives 1)
  {
    id: '5-1',
    part: 5,
    name: 'Abyssal Vault I',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.35,
    braidRatio: 0.45,
    goalDistRange: [15, 20],
    trapsEnabled: true,
    numTraps: 6,
    numRocks: 5,
    numSpikes: 5,
    maxBlocks: 36,
    dungeonTime: 240,
    defaultSwapTime: 90,
    fogRadius: 3,
    lives: 1,
    unlockOrder: 12,
    implementedInBuild: false,
  },
  {
    id: '5-2',
    part: 5,
    name: 'Abyssal Vault II',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.30,
    braidRatio: 0.50,
    goalDistRange: [15, 20],
    trapsEnabled: true,
    numTraps: 6,
    numRocks: 6,
    numSpikes: 5,
    maxBlocks: 35,
    dungeonTime: 240,
    defaultSwapTime: 90,
    fogRadius: 3,
    lives: 1,
    unlockOrder: 13,
    implementedInBuild: false,
  },
  {
    id: '5-3',
    part: 5,
    name: 'Abyssal Vault III',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.25,
    braidRatio: 0.50,
    goalDistRange: [16, 22],
    trapsEnabled: true,
    numTraps: 6,
    numRocks: 6,
    numSpikes: 6,
    maxBlocks: 34,
    dungeonTime: 240,
    defaultSwapTime: 90,
    fogRadius: 3,
    lives: 1,
    unlockOrder: 14,
    implementedInBuild: false,
  },
  {
    id: '5-4',
    part: 5,
    name: 'Abyssal Vault IV',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.25,
    braidRatio: 0.50,
    goalDistRange: [16, 22],
    trapsEnabled: true,
    numTraps: 7,
    numRocks: 6,
    numSpikes: 6,
    maxBlocks: 32,
    dungeonTime: 240,
    defaultSwapTime: 90,
    fogRadius: 3,
    lives: 1,
    unlockOrder: 15,
    implementedInBuild: false,
  },

  // Part 6: Boss (13x13 playable, fogRadius 3, defaultSwapTime 90, lives 1)
  {
    id: '6-1',
    part: 6,
    name: 'Heart of the Labyrinth',
    isTutorial: false,
    playableSize: 13,
    physicalSize: 15,
    newestProbability: 0.20,
    braidRatio: 0.55,
    goalDistRange: [16, 24],
    trapsEnabled: true,
    numTraps: 7,
    numRocks: 7,
    numSpikes: 7,
    maxBlocks: 30,
    dungeonTime: 240,
    defaultSwapTime: 90,
    fogRadius: 3,
    lives: 1,
    unlockOrder: 16,
    implementedInBuild: false,
  },
];

export interface PinCoord {
  x: number;
  y: number;
}

export interface PartInfo {
  part: number;
  title: string;
  badge: string;
  subtitle: string;
  pins: Record<string, PinCoord>;
}

/** ข้อมูลแสดงผลของแต่ละ Part (1–6) พร้อมพิกัด Pin บนพื้นห้องทอดเข้าสู่ประตูโถงกลาง (หน่วย % ของหน้าจอ) */
export const PART_INFO: Record<number, PartInfo> = {
  1: {
    part: 1,
    title: 'Awakening in the Tomb',
    badge: '9×9',
    subtitle: 'Learn the ropes — No traps',
    pins: {
      '1-1': { x: 42, y: 80 },
      '1-2': { x: 53, y: 59 },
    },
  },
  2: {
    part: 2,
    title: 'Trap & Shortcut Trials',
    badge: '13×13',
    subtitle: 'Braid loops, spikes, rocks & traps',
    pins: {
      '2-1': { x: 38, y: 83 },
      '2-2': { x: 56, y: 69 },
      '2-3': { x: 50, y: 56 },
    },
  },
  3: {
    part: 3,
    title: 'Shadow Gallery',
    badge: '13×13',
    subtitle: 'Deeper fog & hidden relics',
    pins: {
      '3-1': { x: 38, y: 83 },
      '3-2': { x: 56, y: 69 },
      '3-3': { x: 50, y: 56 },
    },
  },
  4: {
    part: 4,
    title: 'Cursed Catacombs',
    badge: '13×13',
    subtitle: 'Tomb guardians & danger zones',
    pins: {
      '4-1': { x: 38, y: 83 },
      '4-2': { x: 56, y: 69 },
      '4-3': { x: 50, y: 56 },
    },
  },
  5: {
    part: 5,
    title: 'Abyssal Vault',
    badge: '13×13',
    subtitle: 'Ancient loops & conditions',
    pins: {
      '5-1': { x: 36, y: 85 },
      '5-2': { x: 56, y: 74 },
      '5-3': { x: 45, y: 64 },
      '5-4': { x: 50, y: 55 },
    },
  },
  6: {
    part: 6,
    title: 'Heart of the Labyrinth',
    badge: '13×13 BOSS',
    subtitle: 'Final Trial',
    pins: {
      '6-1': { x: 50, y: 66 },
    },
  },
};

/** ค้นหา StageConfig ตาม stageId */
export function getStageById(stageId: string): StageConfig | undefined {
  if (!stageId) return undefined;
  return STAGES.find((stage) => stage.id === stageId);
}

/** ค้นหา stageId ถัดไปตาม unlockOrder */
export function getNextStageId(stageId: string): string | null {
  const current = getStageById(stageId);
  if (!current) return null;
  const next = STAGES.find((stage) => stage.unlockOrder === current.unlockOrder + 1);
  return next ? next.id : null;
}

/**
 * ตรวจสอบสิทธิ์ปลดล็อกด่านสำหรับ Host:
 * - ด่าน 1-1 ปลดล็อกเสมอ
 * - ด่านอื่นที่ implementedInBuild จะปลดล็อกเมื่อ adminOverride === true หรือด่านก่อนหน้า (unlockOrder - 1) อยู่ใน hostClearedStages
 */
export function isStageUnlockedForHost(
  stageId: string,
  hostClearedStages: string[],
  adminOverride: boolean
): boolean {
  const stage = getStageById(stageId);
  if (!stage) return false;
  if (stage.id === '1-1') return true;
  if (!stage.implementedInBuild) return false;
  if (adminOverride === true) return true;

  const prevStage = STAGES.find((s) => s.unlockOrder === stage.unlockOrder - 1);
  if (!prevStage) return false;
  return hostClearedStages.includes(prevStage.id);
}

/**
 * คำนวณค่าเริ่มต้นของด่านที่ถูกเลือกในหน้า Stage Select:
 * - หากปลดล็อกเพียง 1 ด่าน (เช่น 1-1 ด่านเดียว) จะเลือกด่านนั้นให้อัตโนมัติ
 * - หากปลดล็อกมากกว่า 1 ด่าน จะคืนค่า '' เพื่อให้คลิกเลือกหมุดด่านเอง
 */
export function getInitialSelectedStageId(
  hostClearedStages: string[],
  adminOverride: boolean
): string {
  const unlocked = STAGES.filter(
    (s) => s.implementedInBuild && isStageUnlockedForHost(s.id, hostClearedStages, adminOverride)
  );
  return unlocked.length === 1 ? unlocked[0].id : '';
}
