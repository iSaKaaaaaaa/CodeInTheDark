import { StageConfig } from "../config/stages";

/** โครงสร้างข้อมูลแผนที่เขาวงกตที่ถูกสุ่มสร้างขึ้น */
export interface GeneratedMap {
  seed: number;
  stageId: string;
  part: number;
  playableSize: number;
  physicalSize: number;
  isTutorial: boolean;
  fogRadius: number;
  maxBlocks: number;
  dungeonTime: number;
  swapTime: number;
  lives: number;
  trapsEnabled: boolean;
  braidRatio: number;
  hostInitialRole?: "driver" | "navigator";
  map: string[];
  walls: { x: number; y: number }[];
  traps: { x: number; y: number }[];
  rocks: { x: number; y: number }[];
  spikes: { x: number; y: number }[];
  start: { x: number; y: number };
  goal: { x: number; y: number };
}

const COL_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];

/** แปลงพิกัด Physical (1..playableSize) เป็นรูปแบบคอลัมน์ตัวอักษรและแถวตัวเลข เช่น (A,1) */
export function formatBoardCoord(x: number, y: number, playableSize = 13): string {
  const maxCoord = Math.max(1, Math.min(COL_LABELS.length, playableSize));
  const col = COL_LABELS[Math.max(1, Math.min(maxCoord, x)) - 1] ?? "A";
  const row = Math.max(1, Math.min(maxCoord, y));
  return `(${col},${row})`;
}

/** ตัวสร้างตัวเลขสุ่มแบบกำหนด Seed เพื่อให้ผลลัพธ์การสร้างแผนที่เหมือนเดิมทุกครั้งจาก Seed เดียวกัน */
class SeededRandom {
  private seed: number;
  constructor(seed: number) {
    this.seed = seed;
  }

  next(): number {
    const x = Math.sin(this.seed++) * 10000;
    return x - Math.floor(x);
  }

  choice<T>(arr: T[]): T {
    const index = Math.floor(this.next() * arr.length);
    return arr[index];
  }
}

/** สุ่มเลือกจุดเริ่มต้นของผู้เล่นบนขอบเขตของตารางแผนที่ */
function chooseStartNode(
  logicalWidth: number,
  logicalHeight: number,
  rng: SeededRandom
): { startPhysical: { x: number; y: number }; startLogical: [number, number] } {
  const borderEdges: { logical: [number, number]; physical: [number, number] }[] = [];

  for (let y = 0; y < logicalHeight; y++) {
    borderEdges.push({ logical: [0, y], physical: [0, y * 2 + 1] });
    borderEdges.push({ logical: [logicalWidth - 1, y], physical: [logicalWidth * 2, y * 2 + 1] });
  }
  for (let x = 0; x < logicalWidth; x++) {
    borderEdges.push({ logical: [x, 0], physical: [x * 2 + 1, 0] });
    borderEdges.push({ logical: [x, logicalHeight - 1], physical: [x * 2 + 1, logicalHeight * 2] });
  }

  const chosenStart = rng.choice(borderEdges);

  return {
    startPhysical: { x: chosenStart.physical[0], y: chosenStart.physical[1] },
    startLogical: chosenStart.logical,
  };
}

/** ค้นหาตำแหน่งจุดสิ้นสุด (Goal) โดยใช้ระยะทางขั้นต่ำและสูงสุดผ่าน BFS */
function findGoalByDistance(
  startLogical: [number, number],
  adjacency: Map<string, Set<string>>,
  rng: SeededRandom,
  minDist: number,
  maxDist: number
): { x: number; y: number } {
  const toKey = (cell: [number, number]) => `${cell[0]},${cell[1]}`;
  const fromKey = (key: string) => key.split(",").map(Number) as [number, number];

  const distances = new Map<string, number>();
  const queue: [string, number][] = [[toKey(startLogical), 0]];
  distances.set(toKey(startLogical), 0);

  while (queue.length > 0) {
    const [currKey, dist] = queue.shift()!;
    const neighbors = adjacency.get(currKey);
    if (neighbors) {
      for (const nKey of neighbors) {
        if (!distances.has(nKey)) {
          distances.set(nKey, dist + 1);
          queue.push([nKey, dist + 1]);
        }
      }
    }
  }

  const validCandidates: [number, number][] = [];
  let maxDistance = 0;
  let furthestNode: [number, number] | null = null;

  for (const [key, dist] of distances.entries()) {
    if (dist >= minDist && dist <= maxDist) {
      validCandidates.push(fromKey(key));
    }
    if (dist > maxDistance) {
      maxDistance = dist;
      furthestNode = fromKey(key);
    }
  }

  if (validCandidates.length > 0) {
    const chosen = rng.choice(validCandidates);
    return { x: chosen[0] * 2 + 1, y: chosen[1] * 2 + 1 };
  } else if (furthestNode) {
    return { x: furthestNode[0] * 2 + 1, y: furthestNode[1] * 2 + 1 };
  } else {
    return { x: startLogical[0] * 2 + 1, y: startLogical[1] * 2 + 1 };
  }
}

/** สร้างเส้นทางเขาวงกตด้วย Growing Tree Algorithm */
function generateGrowingTree(
  logicalWidth: number,
  logicalHeight: number,
  initialCell: [number, number],
  rng: SeededRandom,
  newestProbability: number
): Map<string, Set<string>> {
  const adjacency = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const active: [number, number][] = [];

  const toKey = (cell: [number, number]) => `${cell[0]},${cell[1]}`;

  visited.add(toKey(initialCell));
  active.push(initialCell);

  while (active.length > 0) {
    let activeIndex: number;
    if (rng.next() < newestProbability) {
      activeIndex = active.length - 1;
    } else {
      activeIndex = Math.floor(rng.next() * active.length);
    }
    const current = active[activeIndex];

    const neighbors: [number, number][] = [];
    const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (const [dx, dy] of dirs) {
      const nx = current[0] + dx;
      const ny = current[1] + dy;
      if (nx >= 0 && nx < logicalWidth && ny >= 0 && ny < logicalHeight) {
        if (!visited.has(toKey([nx, ny]))) {
          neighbors.push([nx, ny]);
        }
      }
    }

    if (neighbors.length === 0) {
      active.splice(activeIndex, 1);
      continue;
    }

    const nextCell = rng.choice(neighbors);
    const currKey = toKey(current);
    const nextKey = toKey(nextCell);

    if (!adjacency.has(currKey)) adjacency.set(currKey, new Set());
    if (!adjacency.has(nextKey)) adjacency.set(nextKey, new Set());

    adjacency.get(currKey)!.add(nextKey);
    adjacency.get(nextKey)!.add(currKey);

    visited.add(nextKey);
    active.push(nextCell);
  }

  return adjacency;
}

/**
 * เปิดกำแพงเพิ่มเติมตามค่า braidRatio เพื่อสร้างทางแยก/ทางลัด (Loops)
 * โดยให้ความสำคัญกับเซลล์ทางตัน (degree === 1) ก่อน
 */
function applyBraiding(
  logicalWidth: number,
  logicalHeight: number,
  adjacency: Map<string, Set<string>>,
  braidRatio: number,
  rng: SeededRandom
): void {
  if (braidRatio <= 0) return;

  const logicalEdgeCandidates: [string, string][] = [];
  for (let y = 0; y < logicalHeight; y++) {
    for (let x = 0; x < logicalWidth; x++) {
      const k1 = `${x},${y}`;
      if (x + 1 < logicalWidth) {
        const k2 = `${x + 1},${y}`;
        if (!adjacency.get(k1)?.has(k2)) {
          logicalEdgeCandidates.push([k1, k2]);
        }
      }
      if (y + 1 < logicalHeight) {
        const k2 = `${x},${y + 1}`;
        if (!adjacency.get(k1)?.has(k2)) {
          logicalEdgeCandidates.push([k1, k2]);
        }
      }
    }
  }

  const targetOpen = Math.min(
    logicalEdgeCandidates.length,
    Math.max(0, Math.round(braidRatio * logicalEdgeCandidates.length))
  );
  if (targetOpen === 0) return;

  const remaining = shuffle(logicalEdgeCandidates, rng);
  const degreeOf = (k: string) => adjacency.get(k)?.size ?? 0;

  for (let opened = 0; opened < targetOpen && remaining.length > 0; opened++) {
    let idx = remaining.findIndex(([a, b]) => degreeOf(a) === 1 && degreeOf(b) === 1);
    if (idx === -1) {
      idx = remaining.findIndex(([a, b]) => degreeOf(a) === 1 || degreeOf(b) === 1);
    }
    if (idx === -1) {
      idx = 0;
    }

    const [a, b] = remaining.splice(idx, 1)[0];
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  }
}

/** ค้นหาเส้นทางที่สั้นที่สุดจากจุดเริ่มต้นไปยังเป้าหมายเพื่อป้องกันไม่ให้วางสิ่งกีดขวางทับ */
function findShortestPath(
  start: { x: number; y: number },
  goal: { x: number; y: number },
  walkable: Set<string>
): Set<string> {
  const queue: { x: number; y: number; path: string[] }[] = [
    { x: start.x, y: start.y, path: [`${start.x},${start.y}`] },
  ];
  const visited = new Set<string>();
  visited.add(`${start.x},${start.y}`);

  while (queue.length > 0) {
    const { x, y, path } = queue.shift()!;
    if (x === goal.x && y === goal.y) {
      return new Set(path);
    }

    const dirs = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      const key = `${nx},${ny}`;
      if (walkable.has(key) && !visited.has(key)) {
        visited.add(key);
        queue.push({ x: nx, y: ny, path: [...path, key] });
      }
    }
  }
  return new Set();
}

/**
 * ค้นหาเส้นทางอ้อม (Detour Path) ที่หลีกเลี่ยงช่องภายในอย่างน้อย 1 ช่องของเส้นทางที่สั้นที่สุด
 * เพื่อใช้ล็อกเป็นเส้นทางปลอดภัย และนำกับดักไปเฝ้าเส้นทางลัดแทน
 */
function findDetourPath(
  start: { x: number; y: number },
  goal: { x: number; y: number },
  walkable: Set<string>,
  shortestPath: Set<string>,
  excludedFromBlocking: Set<string>,
  rng: SeededRandom
): Set<string> | null {
  const internalShortestTiles = Array.from(shortestPath).filter(
    (k) => !excludedFromBlocking.has(k)
  );
  if (internalShortestTiles.length === 0) return null;

  const shuffledTiles = shuffle(internalShortestTiles, rng);
  let bestDetour: Set<string> | null = null;
  let bestShortcutCount = -1;

  for (const blockedTile of shuffledTiles) {
    const walkableWithoutTile = new Set(walkable);
    walkableWithoutTile.delete(blockedTile);
    const candidate = findShortestPath(start, goal, walkableWithoutTile);
    if (candidate.size > 0) {
      let shortcutCount = 0;
      for (const k of shortestPath) {
        if (!candidate.has(k) && !excludedFromBlocking.has(k)) {
          shortcutCount++;
        }
      }
      if (shortcutCount > bestShortcutCount) {
        bestShortcutCount = shortcutCount;
        bestDetour = candidate;
      }
    }
  }

  return bestDetour;
}

/** สลับตำแหน่งข้อมูลในอาเรย์แบบสุ่ม */
function shuffle<T>(array: T[], rng: SeededRandom): T[] {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

interface InternalMapOptions {
  physicalWidth: number;
  physicalHeight: number;
  seed?: number;
  stageId: string;
  part: number;
  playableSize: number;
  isTutorial: boolean;
  newestProbability: number;
  braidRatio: number;
  goalDistRange: [number, number];
  trapsEnabled: boolean;
  numTraps: number;
  numRocks: number;
  numSpikes: number;
  maxBlocks: number;
  dungeonTime: number;
  swapTime: number;
  fogRadius: number;
  lives: number;
}

function buildGeneratedMap(options: InternalMapOptions): GeneratedMap {
  const {
    physicalWidth,
    physicalHeight,
    seed,
    stageId,
    part,
    playableSize,
    isTutorial,
    newestProbability,
    braidRatio,
    goalDistRange,
    trapsEnabled,
    numTraps,
    numRocks,
    numSpikes,
    maxBlocks,
    dungeonTime,
    swapTime,
    fogRadius,
    lives,
  } = options;

  const resolvedSeed = seed !== undefined ? seed : Math.floor(Math.random() * 1000000);
  const rng = new SeededRandom(resolvedSeed);

  const logicalWidth = Math.floor((physicalWidth - 1) / 2);
  const logicalHeight = Math.floor((physicalHeight - 1) / 2);

  const { startPhysical, startLogical } = chooseStartNode(logicalWidth, logicalHeight, rng);

  const logicalAdjacency = generateGrowingTree(
    logicalWidth,
    logicalHeight,
    startLogical,
    rng,
    newestProbability
  );

  applyBraiding(logicalWidth, logicalHeight, logicalAdjacency, braidRatio, rng);

  const goalPhysical = findGoalByDistance(
    startLogical,
    logicalAdjacency,
    rng,
    goalDistRange[0],
    goalDistRange[1]
  );

  const walkable = new Set<string>();
  const toKey = (x: number, y: number) => `${x},${y}`;

  walkable.add(toKey(startPhysical.x, startPhysical.y));
  walkable.add(toKey(startLogical[0] * 2 + 1, startLogical[1] * 2 + 1));

  for (const [key, neighbors] of logicalAdjacency.entries()) {
    const [cx, cy] = key.split(",").map(Number);
    const px = cx * 2 + 1;
    const py = cy * 2 + 1;
    walkable.add(toKey(px, py));
    for (const neighborKey of neighbors) {
      const [nx, ny] = neighborKey.split(",").map(Number);
      walkable.add(toKey(nx * 2 + 1, ny * 2 + 1));
      walkable.add(toKey(cx + nx + 1, cy + ny + 1));
    }
  }

  const startKey = toKey(startPhysical.x, startPhysical.y);
  const goalKey = toKey(goalPhysical.x, goalPhysical.y);
  const shortestPath = findShortestPath(startPhysical, goalPhysical, walkable);

  const startNeighbors = new Set<string>();
  const dirs = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  for (const [dx, dy] of dirs) {
    startNeighbors.add(toKey(startPhysical.x + dx, startPhysical.y + dy));
  }

  const excludedTiles = new Set<string>([startKey, goalKey, ...startNeighbors]);

  let trapsKeys: string[] = [];
  let rocksKeys: string[] = [];
  let spikesKeys: string[] = [];

  if (trapsEnabled && numTraps + numRocks + numSpikes > 0) {
    let guaranteedSafePath = shortestPath;
    let prioritizedShortcutCells: string[] = [];

    if (braidRatio > 0) {
      const detourPath = findDetourPath(
        startPhysical,
        goalPhysical,
        walkable,
        shortestPath,
        excludedTiles,
        rng
      );
      if (detourPath && detourPath.size > 0) {
        guaranteedSafePath = detourPath;
        prioritizedShortcutCells = Array.from(shortestPath).filter(
          (k) => !guaranteedSafePath.has(k) && !excludedTiles.has(k)
        );
      }
    }

    const shortcutSet = new Set(prioritizedShortcutCells);
    const remainingSafeCandidates = Array.from(walkable).filter(
      (k) =>
        !guaranteedSafePath.has(k) &&
        !shortcutSet.has(k) &&
        !excludedTiles.has(k)
    );

    const orderedCandidates = [
      ...shuffle(prioritizedShortcutCells, rng),
      ...shuffle(remainingSafeCandidates, rng),
    ];

    // สร้างรายการชนิดสิ่งกีดขวางแบบสลับกันเพื่อไม่ให้ชนิดใดชนิดหนึ่งกระจุกตัวบนทางลัดทั้งหมด
    const hazardTypes: ("T" | "R" | "S")[] = [];
    let tRem = numTraps;
    let rRem = numRocks;
    let sRem = numSpikes;
    while (tRem > 0 || rRem > 0 || sRem > 0) {
      if (tRem > 0) {
        hazardTypes.push("T");
        tRem--;
      }
      if (rRem > 0) {
        hazardTypes.push("R");
        rRem--;
      }
      if (sRem > 0) {
        hazardTypes.push("S");
        sRem--;
      }
    }

    const countToPlace = Math.min(hazardTypes.length, orderedCandidates.length);
    const selectedCoords = orderedCandidates.slice(0, countToPlace);
    const selectedTypes = shuffle(hazardTypes.slice(0, countToPlace), rng);

    for (let i = 0; i < countToPlace; i++) {
      const coordKey = selectedCoords[i];
      const hType = selectedTypes[i];
      if (hType === "T") trapsKeys.push(coordKey);
      else if (hType === "R") rocksKeys.push(coordKey);
      else spikesKeys.push(coordKey);
    }
  }

  // ตรวจสอบความถูกต้องว่ามีเส้นทางปลอดกับดัก 100% จากจุดเริ่มต้นถึงเป้าหมายเสมอ
  const walkableWithoutObstacles = new Set(walkable);
  for (const k of trapsKeys) walkableWithoutObstacles.delete(k);
  for (const k of rocksKeys) walkableWithoutObstacles.delete(k);
  for (const k of spikesKeys) walkableWithoutObstacles.delete(k);

  if (findShortestPath(startPhysical, goalPhysical, walkableWithoutObstacles).size === 0) {
    throw new Error(`Map generation invariant failed for stage ${stageId}: no trap-free path exists.`);
  }

  const keyToCoord = (key: string) => {
    const [x, y] = key.split(",").map(Number);
    return { x, y };
  };

  const traps = trapsKeys.map(keyToCoord);
  const rocks = rocksKeys.map(keyToCoord);
  const spikes = spikesKeys.map(keyToCoord);

  const trapsSet = new Set(trapsKeys);
  const rocksSet = new Set(rocksKeys);
  const spikesSet = new Set(spikesKeys);

  const walls: { x: number; y: number }[] = [];
  const mapRows: string[] = [];

  for (let y = 0; y < physicalHeight; y++) {
    let rowStr = "";
    for (let x = 0; x < physicalWidth; x++) {
      const key = toKey(x, y);
      if (x === startPhysical.x && y === startPhysical.y) {
        rowStr += "P";
      } else if (x === goalPhysical.x && y === goalPhysical.y) {
        rowStr += "G";
      } else if (trapsSet.has(key)) {
        rowStr += "T";
      } else if (rocksSet.has(key)) {
        rowStr += "R";
      } else if (spikesSet.has(key)) {
        rowStr += "S";
      } else if (walkable.has(key)) {
        rowStr += ".";
      } else {
        rowStr += "#";
        walls.push({ x, y });
      }
    }
    mapRows.push(rowStr);
  }

  return {
    seed: resolvedSeed,
    stageId,
    part,
    playableSize,
    physicalSize: physicalWidth,
    isTutorial,
    fogRadius,
    maxBlocks,
    dungeonTime,
    swapTime,
    lives,
    trapsEnabled,
    braidRatio,
    map: mapRows,
    walls,
    traps,
    rocks,
    spikes,
    start: startPhysical,
    goal: goalPhysical,
  };
}

/**
 * ฟังก์ชันหลักในการสร้างแผนที่เขาวงกตแบบ Backwards-Compatible:
 * 1. คำนวณ Logical Grid และขยายเป็น Physical Grid
 * 2. สุ่มสร้างเส้นทางเขาวงกตและหาตำแหน่ง Goal ที่เหมาะสม
 * 3. หาเส้นทางที่สั้นที่สุด (Optimal Path) เพื่อสงวนไว้เป็นทางเดินที่ปลอดภัย
 * 4. สุ่มวางสิ่งกีดขวาง (หลุมพราง, หิน, หนาม) ในเส้นทางแยกหรือทางตัน
 * 5. ประกอบตารางสตริงและรวบรวมพิกัดอุปสรรคทั้งหมด
 */
export function generateMap(
  physicalWidth: number,
  physicalHeight: number,
  seed?: number
): GeneratedMap {
  return buildGeneratedMap({
    physicalWidth,
    physicalHeight,
    seed,
    stageId: "custom",
    part: 0,
    playableSize: Math.max(1, physicalWidth - 2),
    isTutorial: false,
    newestProbability: 0.65,
    braidRatio: 0,
    goalDistRange: [12, 15],
    trapsEnabled: true,
    numTraps: 3,
    numRocks: 3,
    numSpikes: 3,
    maxBlocks: 50,
    dungeonTime: 300,
    swapTime: 120,
    fogRadius: 5,
    lives: 2,
  });
}

/** สร้างแผนที่เขาวงกตตามสเปกของด่าน (StageConfig) */
export function generateMapForStage(stage: StageConfig, seed?: number): GeneratedMap {
  return buildGeneratedMap({
    physicalWidth: stage.physicalSize,
    physicalHeight: stage.physicalSize,
    seed,
    stageId: stage.id,
    part: stage.part,
    playableSize: stage.playableSize,
    isTutorial: stage.isTutorial,
    newestProbability: stage.newestProbability,
    braidRatio: stage.braidRatio,
    goalDistRange: stage.goalDistRange,
    trapsEnabled: stage.trapsEnabled,
    numTraps: stage.numTraps,
    numRocks: stage.numRocks,
    numSpikes: stage.numSpikes,
    maxBlocks: stage.maxBlocks,
    dungeonTime: stage.dungeonTime,
    swapTime: stage.defaultSwapTime,
    fogRadius: stage.fogRadius,
    lives: stage.lives,
  });
}
