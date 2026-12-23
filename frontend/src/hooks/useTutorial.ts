import { useRef, useState, useEffect, useCallback, useMemo } from "react";
import { Socket } from "socket.io-client";

interface UseTutorialOptions {
  socket: Socket | null;
  role: "driver" | "navigator" | null;
  isTutorialStage?: boolean;
  playableSize?: number;
  goalCoord?: string;
  /** Where the goal sits, e.g. "near the top-right corner" (see describeArea) */
  goalArea?: string;
  playerPos?: { x: number; y: number };
  walls?: { x: number; y: number }[];
  /** Traps = every tile only the Driver can see (holes, spikes, rocks). */
  traps?: { x: number; y: number }[];
}

export type TutorialMoveDir = "Up" | "Down" | "Left" | "Right";

const DIR_TO_BLOCK_TYPE: Record<TutorialMoveDir, string> = {
  Up: "move_up",
  Down: "move_down",
  Left: "move_left",
  Right: "move_right",
};

const COL_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];

// แปลงพิกัดแกน (x, y ในช่วง 1..playableSize) เป็นพิกัดกระดาน เช่น (3, 5) -> "C5"
function toCoord(x: number, y: number, playableSize = 13): string {
  if (x >= 1 && x <= playableSize && y >= 1 && y <= playableSize) {
    return `${COL_LABELS[x - 1]}${y}`;
  }
  return `(${x},${y})`;
}

/**
 * โครงสร้างลำดับขั้นตอนโหมดฝึกสอน (Tutorial State Machine):
 *   0  = เคยฝึกสอนแล้ว (รอเพื่อนร่วมทีม)
 *   1  = แนะนำเกมและบทบาทผู้เล่น (Welcome & Role Intro)
 *   2  = ทำความเข้าใจแผนที่ (Driver: ธงเป้าหมาย & กับดัก / Navigator: กำแพงหิน & หมอก Fog of War)
 *   3  = นับถอยหลัง 5 วินาทีก่อนเริ่มภารกิจฝึกฝนจริง
 *
 *   -- ฝั่ง DRIVER Interactive --
 *  10  = หาพิกัดธงเป้าหมาย 🚩 และพิมพ์บอกในช่องแชต
 *  13  = หาพิกัดกับดัก/หนาม/หิน 🕳 และพิมพ์เตือนในช่องแชต (ข้ามหากด่านไม่มีกับดัก)
 *  11  = ลากบล็อกคำสั่งเดินจาก Toolbox ไปวางใน Workspace
 *  12  = กดปุ่ม RUN ▶ เพื่อทดสอบการเดิน และกดยืนยันความพร้อม READY
 *
 *   -- ฝั่ง NAVIGATOR Interactive --
 *  20  = รับข้อความจำลองจาก Driver -> ตรวจสอบแผนที่แล้วพิมพ์แนะนำทิศทางที่ปลอดภัยในแชต
 *  22  = ตรวจสอบแผงโค้ดโหมดดูอย่างเดียว (VIEW ONLY) และกดยืนยันความพร้อม READY
 *
 *   5  = แจ้งเตือนระบบการสลับบทบาท (Role Swap) และเวลารวมดันเจี้ยน
 *  99  = โหมดฝึกสอนเสร็จสมบูรณ์ พร้อมเริ่มเล่นเกมจริง!
 */
export function useTutorial({
  socket,
  role,
  isTutorialStage = true,
  playableSize = 13,
  goalCoord,
  goalArea,
  playerPos,
  walls,
  traps,
}: UseTutorialOptions) {
  const [tutorialStep, setTutorialStep] = useState(() => {
    if (!isTutorialStage) return 99;
    return localStorage.getItem("tutorialCompleted") === "true" ? 0 : 1;
  });
  const [selfReady, setSelfReady] = useState(() => {
    if (!isTutorialStage) return false;
    return localStorage.getItem("tutorialCompleted") === "true";
  });
  const [partnerReady, setPartnerReady] = useState(false);
  const [countdown, setCountdown] = useState(5);
  const justCompletedRef = useRef(false);

  // อัปเดตตำแหน่งผู้เล่น กำแพง และกับดักล่าสุดลงใน Ref สำหรับการตรวจสอบความถูกต้องของแชต
  const playerPosRef = useRef(playerPos);
  const wallsRef = useRef(walls);
  const trapsRef = useRef(traps);
  useEffect(() => {
    playerPosRef.current = playerPos;
    wallsRef.current = walls;
    trapsRef.current = traps;
  }, [playerPos, walls, traps]);

  // คำนวณรายการพิกัดกับดัก (เช่น ["C5", "H9"]) และตรวจสอบว่ามีกับดักในด่านหรือไม่
  const trapCoords = useMemo(
    () => (traps || []).map((t) => toCoord(t.x, t.y, playableSize)),
    [traps, playableSize]
  );
  const hasTraps = trapCoords.length > 0;
  const trapCoord = trapCoords[0] || "";

  // คำนวณทิศทางที่เปิดโล่งจริงจากจุดเริ่มต้นเพื่อให้ Navigator (AI Partner) แนะนำในโหมดฝึกซ้อมของ Driver
  const suggestedMoveDir: TutorialMoveDir = useMemo(() => {
    const px = playerPos?.x ?? 1;
    const py = playerPos?.y ?? 1;
    const wallSet = new Set((walls || []).map((w) => `${w.x},${w.y}`));
    const trapSet = new Set((traps || []).map((t) => `${t.x},${t.y}`));
    const isOpen = (x: number, y: number) =>
      x >= 1 &&
      x <= playableSize &&
      y >= 1 &&
      y <= playableSize &&
      !wallSet.has(`${x},${y}`) &&
      !trapSet.has(`${x},${y}`);

    const candidates: { dir: TutorialMoveDir; x: number; y: number }[] = [
      { dir: "Down", x: px, y: py + 1 },
      { dir: "Right", x: px + 1, y: py },
      { dir: "Up", x: px, y: py - 1 },
      { dir: "Left", x: px - 1, y: py },
    ];
    return candidates.find((c) => isOpen(c.x, c.y))?.dir ?? "Down";
  }, [playerPos?.x, playerPos?.y, walls, traps, playableSize]);

  const suggestedBlockType = DIR_TO_BLOCK_TYPE[suggestedMoveDir];
  const suggestedBlockTypeRef = useRef(suggestedBlockType);
  const suggestedMoveDirRef = useRef(suggestedMoveDir);
  const lastWrongBlockWarnRef = useRef<string | null>(null);
  useEffect(() => {
    suggestedBlockTypeRef.current = suggestedBlockType;
    suggestedMoveDirRef.current = suggestedMoveDir;
  }, [suggestedBlockType, suggestedMoveDir]);

  // ตัวแปรสถานะความคืบหน้าของภารกิจฝึกสอน
  const [trapDone, setTrapDone] = useState(false);
  const [dragDone, setDragDone] = useState(false);
  const [runDone, setRunDone] = useState(false);
  const [chatDone, setChatDone] = useState(false);
  const [mockMessage, setMockMessage] = useState<{ sender: string; text: string } | null>(null);

  const tutorialStepRef = useRef(tutorialStep);
  useEffect(() => {
    tutorialStepRef.current = tutorialStep;
  }, [tutorialStep]);

  // นับถอยหลัง 5 วินาทีใน Step 3 ก่อนเริ่ม Interactive Mode
  useEffect(() => {
    if (tutorialStep !== 3) {
      return;
    }

    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          if (role === "driver") {
            setTutorialStep(10);
          } else {
            setTutorialStep(20);
          }
          return 5;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [tutorialStep, role]);

  // Driver Step 10: แจ้งเตือนให้ Driver สังเกตและส่งพิกัดธงเป้าหมาย
  useEffect(() => {
    if (tutorialStep === 10 && role === "driver") {
      const maxCol = COL_LABELS[Math.max(0, Math.min(12, playableSize - 1))];
      const t = setTimeout(() => {
        setMockMessage({
          sender: "[SYSTEM]",
          text: `[TUTORIAL] Find the red Goal Flag${goalArea ? ` (${goalArea})` : ""} at ${goalCoord || `A-${maxCol}, 1-${playableSize}`}, then send its coordinate in Chat!`,
        });
      }, 400);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, role, goalCoord, goalArea, playableSize]);

  // Driver Step 13: แจ้งเตือนให้ Driver สังเกตและส่งพิกัดกับดัก
  useEffect(() => {
    if (tutorialStep === 13 && role === "driver") {
      const t = setTimeout(() => {
        setMockMessage({
          sender: "[SYSTEM]",
          text: "[TUTORIAL] The Navigator cannot see traps! Find any hole, spike or rock on the map and send its coordinate in Chat.",
        });
      }, 400);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, role]);

  // Driver Step 11: จำลองแชตจาก Navigator แนะนำทิศทางที่ปลอดภัยให้ Driver ลองลากบล็อกตามที่แชตบอก
  useEffect(() => {
    if (tutorialStep === 11 && role === "driver") {
      lastWrongBlockWarnRef.current = null;
      const dir = suggestedMoveDirRef.current;
      const t = setTimeout(() => {
        setMockMessage({
          sender: "Navigator (AI Partner)",
          text: `Goal${goalCoord ? ` at ${goalCoord}` : ""} received! The path going ${dir.toUpperCase()} is clear — drag a "Move ${dir}" block into Workspace!`,
        });
      }, 450);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, role, goalCoord]);

  // Driver Step 12: เมื่อกดรันสำเร็จ Navigator จำลองจะชมและชวนกด READY
  useEffect(() => {
    if (tutorialStep === 12 && role === "driver" && runDone) {
      const t = setTimeout(() => {
        setMockMessage({
          sender: "Navigator (AI Partner)",
          text: "Nice move! Click READY so we can start the real stage.",
        });
      }, 450);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, role, runDone]);

  // เลื่อนขั้นตอนอัตโนมัติของ Driver เมื่อทำภารกิจสำเร็จ
  useEffect(() => {
    if (tutorialStep === 10 && chatDone) {
      const t = setTimeout(() => setTutorialStep(hasTraps ? 13 : 11), 800);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, chatDone, hasTraps]);

  useEffect(() => {
    if (tutorialStep === 13 && trapDone) {
      const t = setTimeout(() => setTutorialStep(11), 800);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, trapDone]);

  useEffect(() => {
    if (tutorialStep === 11 && dragDone) {
      const t = setTimeout(() => setTutorialStep(12), 700);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, dragDone]);

  // Navigator Step 20: จำลองข้อความ Driver ถามทิศทางจาก Navigator
  useEffect(() => {
    if (tutorialStep === 20 && role === "navigator") {
      const t = setTimeout(() => {
        setMockMessage({
          sender: "Driver (AI Partner)",
          text: hasTraps
            ? `I cannot see the walls! I can see a trap at ${trapCoord}. Which way is safe to move?`
            : "I cannot see the stone walls! Which direction is clear to move?",
        });
      }, 500);
      return () => clearTimeout(t);
    }
  }, [tutorialStep, role, hasTraps, trapCoord]);

  // Navigator Step 20: เมื่อพิมพ์ตอบแล้ว บอทจะตอบรับและส่งต่อไปยัง Step 22
  useEffect(() => {
    if (tutorialStep === 20 && chatDone) {
      const t1 = setTimeout(() => {
        setMockMessage({
          sender: "Driver (AI Partner)",
          text: "Understood! Preparing to follow your directions.",
        });
      }, 700);

      const t2 = setTimeout(() => {
        setTutorialStep(22);
      }, 1600);

      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [tutorialStep, chatDone]);

  // ตรวจสอบความถูกต้องของข้อความแชตในโหมดฝึกสอน (Interactive Validation)
  const validateTutorialChat = useCallback((input: string): { valid: boolean; feedback?: string } => {
    const text = input.trim();
    if (!text) {
      return { valid: false, feedback: "Please enter a message." };
    }

    // Step 10: Driver must provide correct Goal Coordinate
    if (tutorialStepRef.current === 10) {
      const target = (goalCoord || "").trim().toUpperCase();
      const upperInput = text.toUpperCase().replace(/\s+/g, "");

      const maxCol = COL_LABELS[Math.max(0, Math.min(12, playableSize - 1))];
      // Check for coordinate pattern (e.g. "G1", "F8", "D12")
      const matchesTarget = target ? upperInput.includes(target) : /^[A-M]([1-9]|1[0-3])$/i.test(upperInput);

      if (matchesTarget) {
        setChatDone(true);
        return { valid: true };
      } else {
        return {
          valid: false,
          feedback: `Incorrect coordinate! The flag is ${goalArea || "somewhere on the map"}. Read the column letter and row number from the map edge (hint: ${target || `A-${maxCol}, 1-${playableSize}`}) and send it to your partner.`,
        };
      }
    }

    // Step 13: Driver must report the coordinate of a real trap on the map
    if (tutorialStepRef.current === 13) {
      const upperInput = text.toUpperCase().replace(/\s+/g, "");
      const coords = (trapsRef.current || []).map((t) => toCoord(t.x, t.y, playableSize));
      const hit = coords.find((c) => upperInput.includes(c));
      if (hit) {
        setTrapDone(true);
        return { valid: true };
      }
      return {
        valid: false,
        feedback: "That tile is not a trap! Look for a hole, spike or rock on the map and send its coordinate (column letter + row number).",
      };
    }

    // Step 20: Navigator must give directional guidance on safe path (verified against map walls)
    if (tutorialStepRef.current === 20) {
      const mentionsUp = /\b(up|north)\b|ขึ้น|ข้างบน|เดินขึ้น/i.test(text);
      const mentionsDown = /\b(down|south)\b|ลง|ข้างล่าง|เดินลง/i.test(text);
      const mentionsLeft = /\b(left|west)\b|ซ้าย|เลี้ยวซ้าย|เดินซ้าย/i.test(text);
      const mentionsRight = /\b(right|east)\b|ขวา|เลี้ยวขวา|เดินขวา/i.test(text);

      const hasAnyDirection = mentionsUp || mentionsDown || mentionsLeft || mentionsRight;

      if (!hasAnyDirection) {
        return {
          valid: false,
          feedback: "Please guide your partner with a safe direction (e.g. 'Go Right' or 'Move Down').",
        };
      }

      // Check walls and boundaries for player's current coordinate
      const px = playerPosRef.current?.x ?? 1;
      const py = playerPosRef.current?.y ?? 1;
      const currentWalls = wallsRef.current || [];
      const wallSet = new Set(currentWalls.map((w) => `${w.x},${w.y}`));

      const trapSet = new Set((trapsRef.current || []).map((t) => `${t.x},${t.y}`));

      // Inner walkable is 1..playableSize. Boundary walls are <= 0 or > playableSize.
      const isBlocked = (x: number, y: number) => {
        if (x <= 0 || x > playableSize || y <= 0 || y > playableSize) return true;
        return wallSet.has(`${x},${y}`) || trapSet.has(`${x},${y}`);
      };

      const blockedDirections: string[] = [];
      const safeDirections: string[] = [];

      if (mentionsUp) {
        if (isBlocked(px, py - 1)) blockedDirections.push("Up");
        else safeDirections.push("Up");
      }
      if (mentionsDown) {
        if (isBlocked(px, py + 1)) blockedDirections.push("Down");
        else safeDirections.push("Down");
      }
      if (mentionsLeft) {
        if (isBlocked(px - 1, py)) blockedDirections.push("Left");
        else safeDirections.push("Left");
      }
      if (mentionsRight) {
        if (isBlocked(px + 1, py)) blockedDirections.push("Right");
        else safeDirections.push("Right");
      }

      // If user only suggested directions that hit walls or out-of-bounds:
      if (blockedDirections.length > 0 && safeDirections.length === 0) {
        const openOptions: string[] = [];
        if (!isBlocked(px + 1, py)) openOptions.push("Right");
        if (!isBlocked(px, py + 1)) openOptions.push("Down");
        if (!isBlocked(px - 1, py)) openOptions.push("Left");
        if (!isBlocked(px, py - 1)) openOptions.push("Up");

        const suggestion = openOptions.length > 0 ? ` (Safe paths: ${openOptions.join(" or ")})` : "";
        return {
          valid: false,
          feedback: `Moving ${blockedDirections.join(" / ")} is blocked by ${hasTraps ? "a wall or trap" : "a wall"}! Check the map for an open path${suggestion}.`,
        };
      }

      // Suggested at least one safe, open direction
      if (safeDirections.length > 0) {
        setChatDone(true);
        return { valid: true };
      }

      return {
        valid: false,
        feedback: "Please guide your partner with a safe direction (e.g. 'Go Right' or 'Move Down').",
      };
    }

    return { valid: true };
  }, [goalCoord, goalArea, playableSize, hasTraps]);

  // Callbacks for GameScreen
  const onTutorialBlockDragged = useCallback((workspaceBlockTypes?: string[]) => {
    if (tutorialStepRef.current !== 11) return;
    if (!workspaceBlockTypes || workspaceBlockTypes.length === 0) return;

    const expectedType = suggestedBlockTypeRef.current;
    if (workspaceBlockTypes[0] === expectedType) {
      setDragDone(true);
      return;
    }

    const dir = suggestedMoveDirRef.current;
    if (workspaceBlockTypes.includes(expectedType)) {
      if (lastWrongBlockWarnRef.current !== "wrong_order") {
        lastWrongBlockWarnRef.current = "wrong_order";
        setMockMessage({
          sender: "Navigator (AI Partner)",
          text: `Almost! Remove the other move block above it so "Move ${dir}" runs first.`,
        });
      }
      return;
    }

    const latestType = workspaceBlockTypes[workspaceBlockTypes.length - 1];
    if (lastWrongBlockWarnRef.current !== latestType) {
      lastWrongBlockWarnRef.current = latestType;
      setMockMessage({
        sender: "Navigator (AI Partner)",
        text: `Watch out — that direction is blocked! Please drag a "Move ${dir}" block into Workspace as instructed in chat.`,
      });
    }
  }, []);

  const onTutorialRunPressed = useCallback(() => {
    if (tutorialStepRef.current === 12) setRunDone(true);
  }, []);

  const onTutorialChatSent = useCallback(() => {
    if (tutorialStepRef.current === 10 || tutorialStepRef.current === 13 || tutorialStepRef.current === 20) {
      if (tutorialStepRef.current === 13) setTrapDone(true);
      else setChatDone(true);
    }
  }, []);

  const startInteractiveImmediately = useCallback(() => {
    if (role === "driver") {
      setTutorialStep(10);
    } else {
      setTutorialStep(20);
    }
  }, [role]);

  const completeTutorialIfReady = useCallback(() => {
    const step = tutorialStepRef.current;
    if (step === 12 || step === 22 || step === 0) {
      setTutorialStep(99);
      if (localStorage.getItem("tutorialCompleted") !== "true") {
        justCompletedRef.current = true;
        localStorage.setItem("tutorialCompleted", "true");
      }
    }
  }, []);

  // If already completed, broadcast initial ready signal to partner
  useEffect(() => {
    if (tutorialStep === 0 && socket) {
      socket.emit("sync_game_state", { tutorialReady: true });
    }
  }, [tutorialStep, socket]);

  const selfReadyRef = useRef(selfReady);
  const partnerReadyRef = useRef(partnerReady);
  useEffect(() => {
    selfReadyRef.current = selfReady;
  }, [selfReady]);
  useEffect(() => {
    partnerReadyRef.current = partnerReady;
  }, [partnerReady]);

  // Sync tutorialReady globally (with ack reply so late-mounting lazy GameScreen never misses partner ready)
  useEffect(() => {
    if (!socket) return;
    const onSyncGlobal = (state: { tutorialReady?: boolean; tutorialReadyAck?: boolean }) => {
      if (state.tutorialReady !== undefined) {
        setPartnerReady(state.tutorialReady);
        partnerReadyRef.current = state.tutorialReady;
        if (state.tutorialReady && selfReadyRef.current) {
          if (!state.tutorialReadyAck) {
            socket.emit("sync_game_state", { tutorialReady: true, tutorialReadyAck: true });
          }
          completeTutorialIfReady();
        }
      }
    };
    socket.on("sync_game_state", onSyncGlobal);
    return () => {
      socket.off("sync_game_state", onSyncGlobal);
    };
  }, [socket, completeTutorialIfReady]);

  // Step 5 delay after completion
  useEffect(() => {
    if (tutorialStep === 99 && justCompletedRef.current) {
      const timer = setTimeout(() => {
        setTutorialStep(5);
      }, 5000);
      justCompletedRef.current = false;
      return () => clearTimeout(timer);
    }
  }, [tutorialStep]);

  const markSelfReady = useCallback(() => {
    setSelfReady(true);
    selfReadyRef.current = true;
    if (socket) socket.emit("sync_game_state", { tutorialReady: true });
    if (partnerReadyRef.current) {
      completeTutorialIfReady();
    }
  }, [socket, completeTutorialIfReady]);

  return {
    tutorialStep,
    setTutorialStep,
    tutorialStepRef,
    selfReady,
    partnerReady,
    markSelfReady,
    countdown,
    startInteractiveImmediately,
    mockMessage,
    dragDone,
    runDone,
    chatDone,
    trapDone,
    trapCoord,
    hasTraps,
    suggestedMoveDir,
    onTutorialBlockDragged,
    onTutorialRunPressed,
    onTutorialChatSent,
    validateTutorialChat,
  };
}
