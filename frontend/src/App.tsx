import { useEffect, useRef, lazy, Suspense } from "react";
import LandingPage from "./screens/LandingPage";
import LoginModal from "./screens/LoginModal";
import SetUsernameModal from "./screens/SetUsernameModal";
import SelectPlayScreen from "./screens/SelectPlayScreen";
import CreateRoomScreen from "./screens/CreateRoomScreen";
import JoinRoomScreen from "./screens/JoinRoomScreen";
import StageSelectScreen from "./screens/StageSelectScreen";
import { useSocketStore } from "./store/useSocketStore";

// Lazy load GameScreen เพื่อเพิ่มประสิทธิภาพในการโหลดหน้าเว็บครั้งแรก
const GameScreen = lazy(() => import("./screens/GameScreen"));

export default function App() {
  const { currentScreen, setScreen, socket, roomCode, reconnect, isMuted, volume, userId, initSocket, isLeavingSocket } = useSocketStore();
  const audioRef = useRef<HTMLAudioElement>(null);

  // เชื่อมต่อ Socket อัตโนมัติเมื่อล็อกอิน หรือรีเฟรชหน้าเว็บ (รอให้ explicit_leave_room ปิดซ็อกเก็ตเก่าเสร็จก่อนเสมอ)
  useEffect(() => {
    if (userId && !socket && !isLeavingSocket) {
      if (roomCode) {
        reconnect();
      } else {
        initSocket();
      }
    }
  }, [userId, socket, roomCode, isLeavingSocket, reconnect, initSocket]);

  // ควบคุมเสียงเพลงพื้นหลัง (เริ่มเล่นเฉพาะในหน้าจอเกม และวนลูปตั้งแต่ช่วงวินาทีที่ 10)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.min(1, Math.max(0, (volume / 100) * 0.25));
      audioRef.current.muted = isMuted;

      if (currentScreen === 'game') {
        if (audioRef.current.currentTime === 0) {
          audioRef.current.currentTime = 10;
        }
        audioRef.current.play().catch(e => console.log('Audio play failed:', e));
      } else {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }
  }, [currentScreen, isMuted, volume]);

  // วนลูปเพลงพื้นหลังกลับไปที่วินาทีที่ 10 เพื่อความต่อเนื่องของดนตรี
  const handleAudioEnded = () => {
    if (audioRef.current) {
      audioRef.current.currentTime = 10;
      audioRef.current.play().catch(e => console.log('Audio loop play failed:', e));
    }
  };

  // กำหนดคอมโพเนนต์หน้าจอที่จะแสดงผลตามสถานะ currentScreen ใน Store
  const renderScreen = () => {
    switch (currentScreen) {
      case 'landing':
        return (
          <LandingPage
            onStart={() => setScreen('login')}
          />
        );
      case 'login':
        return (
          <div className="relative">
            <LandingPage onStart={() => {}} contentHidden={true} />
            <LoginModal />
          </div>
        );
      case 'set_username':
        return (
          <div className="relative">
            <LandingPage onStart={() => {}} contentHidden={true} />
            <SetUsernameModal />
          </div>
        );
      case 'select':
        return <SelectPlayScreen />;
      case 'create':
        return <CreateRoomScreen />;
      case 'join':
        return <JoinRoomScreen />;
      case 'stage_select':
        return <StageSelectScreen />;
      case 'game':
        return (
          <Suspense fallback={<div className="h-screen flex items-center justify-center text-white bg-black font-pixel text-2xl">Loading...</div>}>
            <GameScreen />
          </Suspense>
        );
      default:
        return <LandingPage onStart={() => setScreen('login')} />;
    }
  };

  return (
    <>
      <audio ref={audioRef} src="/sounds/bgsound.mp3" onEnded={handleAudioEnded} />
      {renderScreen()}
    </>
  );
}
