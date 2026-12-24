import { useEffect, useRef } from "react";
import * as Blockly from "blockly";
import { Socket } from "socket.io-client";
import { DUNGEON_TIME, MAX_BLOCKS, SWAP_TIME } from "../constants/game";
import { useSocketStore } from "../store/useSocketStore";

interface UseGameTimerOptions {
  socket: Socket | null;
  role: "driver" | "navigator" | null;
  setRole: (role: "driver" | "navigator") => void;
  tutorialStepRef: React.MutableRefObject<number>;
  isWinRef: React.MutableRefObject<boolean>;
  isLoseRef: React.MutableRefObject<boolean>;
  workspaceRef: React.MutableRefObject<Blockly.WorkspaceSvg | null>;
  availableQuotaRef: React.MutableRefObject<number>;
  isPaused?: boolean;
  dungeonTime?: number;
  swapTime?: number;
  maxBlocks?: number;
  setIsLose: (v: boolean) => void;
  setLoseReason: (v: "blocks" | "time" | null) => void;
  setShowSwapAlert: (v: boolean) => void;
  setBlocksLeft: (v: number) => void;
  setExecutionError: (v: string | null) => void;
  setDungeonTimeLeft: (time: number | ((prev: number) => number)) => void;
  setSwapTimeLeft: (time: number | ((prev: number) => number)) => void;
}

/**
 * Custom Hook ควบคุมนาฬิกาจับเวลาของเกม (useGameTimer):
 * - ให้สิทธิ์ฝั่ง Driver เป็น Master Clock นับเวลาเพียงฝั่งเดียวเพื่อป้องกันเวลาคลาดเคลื่อน
 * - หยุดเวลาไว้ตลอดช่วงฝึกสอน (Tutorial Briefing) หรือเมื่อมี Modal/การเชื่อมต่อใหม่คั่นกลาง
 * - นับถอยหลังเวลารวมดันเจี้ยน: หากหมดเวลาจะปรับสถานะเป็นแพ้ (lose_time) และแจ้งบันทึกลง DB
 * - นับถอยหลังเวลาสลับบทบาท: สลับบทบาท Driver <-> Navigator อัตโนมัติ ล้างบล็อกใน Workspace
 * - แยก side-effects ออกนอก state updater เพื่อความปลอดภัยภายใต้ React StrictMode
 */
export function useGameTimer({
  socket,
  role,
  setRole,
  tutorialStepRef,
  isWinRef,
  isLoseRef,
  workspaceRef,
  availableQuotaRef,
  isPaused = false,
  dungeonTime = DUNGEON_TIME,
  swapTime = SWAP_TIME,
  maxBlocks = MAX_BLOCKS,
  setIsLose,
  setLoseReason,
  setShowSwapAlert,
  setBlocksLeft,
  setExecutionError,
  setDungeonTimeLeft,
  setSwapTimeLeft,
}: UseGameTimerOptions) {
  const isSwappingRef = useRef(false);
  const isPausedRef = useRef(isPaused);
  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    isSwappingRef.current = false;
    // ให้เฉพาะ Driver เท่านั้นที่เป็นตัวนับเวลา (Master Clock)
    if (role !== "driver") return;

    const timer = setInterval(() => {
      if (tutorialStepRef.current !== 99) return;
      if (isPausedRef.current) return;
      if (isWinRef.current || isLoseRef.current) return;

      const storeState = useSocketStore.getState();
      const prevDungeon = storeState.dungeonTimeLeft;
      const prevSwap = storeState.swapTimeLeft;

      // จัดการเมื่อเวลาของดันเจี้ยนหมดลง (แพ้การเล่น)
      if (prevDungeon <= 1) {
        isLoseRef.current = true;
        setDungeonTimeLeft(0);
        setIsLose(true);
        setLoseReason("time");
        const blocksUsed = maxBlocks - availableQuotaRef.current;
        if (socket) {
          socket.emit("sync_game_state", {
            dungeonTimeLeft: 0,
            isLose: true,
            loseReason: "time",
          });
          socket.emit("end_game", {
            result: "lose_time",
            timeUsed: dungeonTime,
            blocksUsed,
          });
        }
        return;
      }

      const nextDungeon = Math.max(0, prevDungeon - 1);
      const nextSwap = prevSwap - 1;

      setDungeonTimeLeft(nextDungeon);

      // จัดการเมื่อถึงเวลาสลับบทบาท (Role Swap)
      if (nextSwap <= 0) {
        if (isSwappingRef.current) return;
        isSwappingRef.current = true;

        setSwapTimeLeft(swapTime);
        setRole("navigator");
        setShowSwapAlert(true);
        setExecutionError(null);
        setBlocksLeft(availableQuotaRef.current);

        if (workspaceRef.current) {
          Blockly.Events.disable();
          try {
            workspaceRef.current.clear();
          } finally {
            Blockly.Events.enable();
          }
        }

        if (socket) {
          socket.emit("trigger_role_swap", { newRole: "driver", swapTimeLeft: swapTime });
          socket.emit("sync_game_state", {
            dungeonTimeLeft: nextDungeon,
            swapTimeLeft: swapTime,
          });
        }
        return;
      }

      setSwapTimeLeft(nextSwap);
      if (socket) {
        socket.emit("sync_game_state", {
          dungeonTimeLeft: nextDungeon,
          swapTimeLeft: nextSwap,
        });
      }
    }, 1000);

    return () => {
      clearInterval(timer);
    };
  }, [
    role,
    socket,
    setRole,
    tutorialStepRef,
    isWinRef,
    isLoseRef,
    workspaceRef,
    availableQuotaRef,
    dungeonTime,
    swapTime,
    maxBlocks,
    setIsLose,
    setLoseReason,
    setShowSwapAlert,
    setBlocksLeft,
    setExecutionError,
    setDungeonTimeLeft,
    setSwapTimeLeft,
  ]);
}
