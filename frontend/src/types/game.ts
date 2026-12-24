/** บทบาทของผู้เล่นในเกม (Driver ผู้ขับ หรือ Navigator ผู้นำทาง) */
export type Role = "driver" | "navigator";

/** พิกัดตำแหน่งบนตาราง 2 มิติ (x = แกนนอน, y = แกนตั้ง) */
export interface Position {
  x: number;
  y: number;
}

/** โครงสร้างข้อมูลแผนที่เขาวงกตที่ได้รับจากเซิร์ฟเวอร์ */
export interface MapData {
  seed?: number;
  stageId?: string;
  part?: number;
  playableSize?: number;
  physicalSize?: number;
  isTutorial?: boolean;
  fogRadius?: number;
  maxBlocks?: number;
  star2Blocks?: number;
  dungeonTime?: number;
  swapTime?: number;
  lives?: number;
  trapsEnabled?: boolean;
  braidRatio?: number;
  hostInitialRole?: Role;
  map: string[];
  walls: Position[];
  traps: Position[];
  rocks: Position[];
  spikes: Position[];
  start: Position;
  goal: Position;
}

/** ข้อมูลสถานะของเกมที่ Driver ซิงค์ส่งให้ Navigator แบบ Real-time */
export interface SyncGameStatePayload {
  playerX?: number;
  playerY?: number;
  direction?: "up" | "right" | "down" | "left";
  blocksLeft?: number;
  availableQuota?: number;
  isWin?: boolean;
  isLose?: boolean;
  loseReason?: "blocks" | "time" | null;
  dungeonTimeLeft?: number;
  swapTimeLeft?: number;
  executionError?: string | null;
  reset?: boolean;
  hostInitialRole?: Role;
  tutorialReady?: boolean;
  tutorialReadyAck?: boolean;
}
