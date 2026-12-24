import { useMemo, useState } from 'react';
import { useSocketStore } from '../store/useSocketStore';
import {
  PART_INFO,
  STAGES,
  getStageById,
  isStageUnlockedForHost,
} from '../config/stages';
import StagePrepModal from '../components/StagePrepModal';

/**
 * สร้าง SVG Path เส้นทางเดินบนพื้นห้องโถง (ล็อกอยู่ในพิกัดเดียวกับภาพพื้นหลัง 4:3 เพื่อไม่ให้เพี้ยนตามขนาดจอ PC)
 */
function buildChamberJourneyPath(points: { x: number; y: number }[], doorwayY = 592): string {
  const doorway = { px: 500, py: doorwayY };
  if (points.length === 0) return '';

  const scaled = points.map((p) => ({ px: p.x * 10, py: p.y * 10 }));
  const first = scaled[0];
  const entry = { px: Math.max(300, first.px - 55), py: 855 };

  const allNodes = [entry, ...scaled, doorway];
  let d = `M ${allNodes[0].px} ${allNodes[0].py}`;

  for (let i = 0; i < allNodes.length - 1; i++) {
    const curr = allNodes[i];
    const next = allNodes[i + 1];
    const midY = (curr.py + next.py) / 2;
    d += ` C ${curr.px} ${midY}, ${next.px} ${midY}, ${next.px} ${next.py}`;
  }
  return d;
}

export default function StageSelectScreen() {
  const {
    username,
    coins,
    isAdmin,
    role,
    players,
    roomSettings,
    hostClearedStages,
    hostIsAdmin,
    isMuted,
    volume,
    toggleMute,
    setVolume,
    leaveStage,
    leaveRoom,
    selectStage,
    setAdminOverride,
    openStagePrep,
  } = useSocketStore();

  const isHost = players.length > 0 ? players[0].username === username : role === 'driver';
  const partnerPlayer = players.find((p) => p.username !== username);
  const partnerName = partnerPlayer?.username || 'Waiting...';

  const selectedStage = getStageById(roomSettings.selectedStageId);

  // คำนวณรายการด่านที่ปลดล็อกแล้วทั้งหมดของ Host
  const unlockedImplementedStages = useMemo(
    () =>
      STAGES.filter(
        (s) =>
          s.implementedInBuild &&
          isStageUnlockedForHost(s.id, hostClearedStages, roomSettings.adminOverride)
      ),
    [hostClearedStages, roomSettings.adminOverride]
  );

  const defaultPart = useMemo(() => {
    if (selectedStage) return selectedStage.part;
    if (unlockedImplementedStages.length > 0) {
      return unlockedImplementedStages[unlockedImplementedStages.length - 1].part;
    }
    return 1;
  }, [selectedStage, unlockedImplementedStages]);

  const [activePart, setActivePart] = useState<number>(defaultPart);
  const [prevSelectedId, setPrevSelectedId] = useState<string>(roomSettings.selectedStageId);
  const [partnerInspectStageId, setPartnerInspectStageId] = useState<string | null>(null);
  const [showVolumePopup, setShowVolumePopup] = useState(false);
  const [showLobbyConfirm, setShowLobbyConfirm] = useState(false);

  // ซิงค์ Part ที่แสดงผลเมื่อ Host กดเลือกหมุดด่านใหม่ (ตาม React Render-time State Sync)
  if (roomSettings.selectedStageId !== prevSelectedId) {
    setPrevSelectedId(roomSettings.selectedStageId);
    if (selectedStage && selectedStage.part !== activePart) {
      setActivePart(selectedStage.part);
    }
  }

  const partInfo = PART_INFO[activePart] || PART_INFO[1];
  const partStages = STAGES.filter((s) => s.part === activePart);
  const isPartComingSoon = partStages.every((s) => !s.implementedInBuild);
  const trailPoints = partStages
    .map((s) => partInfo.pins[s.id])
    .filter((p): p is { x: number; y: number } => Boolean(p));
  const doorwayY = activePart === 5 ? 570 : 576;
  const trailPath = buildChamberJourneyPath(trailPoints, doorwayY);

  const isSelectedUnlocked = Boolean(
    selectedStage &&
      selectedStage.implementedInBuild &&
      isStageUnlockedForHost(
        selectedStage.id,
        hostClearedStages,
        roomSettings.adminOverride
      )
  );

  const isAdminUnlockedActive = hostIsAdmin && roomSettings.adminOverride;

  const handleSwitchPart = (delta: number) => {
    const nextPart = Math.min(6, Math.max(1, activePart + delta));
    if (nextPart === activePart) return;
    setActivePart(nextPart);
    setPartnerInspectStageId(null);

    if (isHost) {
      // หากปลดล็อกแค่ 1 ด่าน (1-1 ด่านเดียว) ให้เลือก 1-1 เฉพาะเมื่อเปิดดู Part 1 และล้างเมื่อเลื่อนไปดู Part อื่น
      // หากปลดล็อกมากกว่า 1 ด่าน ไม่ต้องเลือกด่านให้อัตโนมัติ
      if (unlockedImplementedStages.length === 1) {
        const onlyStage = unlockedImplementedStages[0];
        if (onlyStage.part === nextPart) {
          if (roomSettings.selectedStageId !== onlyStage.id) {
            selectStage(onlyStage.id);
          }
        } else if (roomSettings.selectedStageId !== '') {
          selectStage('');
        }
      } else if (selectedStage && selectedStage.part !== nextPart) {
        selectStage('');
      }
    }
  };

  const inspectedPartnerStage = !isHost && partnerInspectStageId ? getStageById(partnerInspectStageId) : undefined;
  const formatMiniClock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="relative w-full min-h-screen flex flex-col justify-between overflow-hidden select-none p-3 sm:p-5 md:p-6 font-game-body bg-[#2a180b]">
      {/* ─── ASPECT-LOCKED 4:3 TOMB STAGE SCENE (Locks Background + Road + Pins together on ALL PC aspect ratios!) ─── */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none flex items-center justify-center">
        <div
          className="relative shrink-0"
          style={{
            width: 'max(100vw, calc(100vh * 4 / 3))',
            height: 'max(100vh, calc(100vw * 3 / 4))',
          }}
        >
          {/* Tomb Hallway Background */}
          <img
            src="/ui/stage_select_bg.jpg?v=2"
            alt=""
            className="absolute inset-0 w-full h-full object-fill pointer-events-none brightness-[1.07] contrast-[1.06]"
          />

          {/* Perspective Winding Floor Path Leading Straight Into the Central Tomb Doorway */}
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)] z-10"
          >
            <defs>
              <radialGradient id="doorwayGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#fde68a" stopOpacity="0.55" />
                <stop offset="65%" stopColor="#f59e0b" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="sandRoadFill" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#e0b873" stopOpacity="0.92" />
                <stop offset="70%" stopColor="#cfa058" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#b8843e" stopOpacity="0.55" />
              </linearGradient>
            </defs>

            {/* Warm Beacon Glow at Doorway Threshold */}
            <ellipse cx="500" cy={doorwayY} rx="65" ry="38" fill="url(#doorwayGlow)" />

            {trailPath && (
              <>
                <path
                  d={trailPath}
                  fill="none"
                  stroke="#3b1f0c"
                  strokeWidth="28"
                  strokeLinecap="round"
                  opacity="0.55"
                />
                <path
                  d={trailPath}
                  fill="none"
                  stroke="#8a5021"
                  strokeWidth="20"
                  strokeLinecap="round"
                  opacity="0.82"
                />
                <path
                  d={trailPath}
                  fill="none"
                  stroke="url(#sandRoadFill)"
                  strokeWidth="12"
                  strokeLinecap="round"
                />
                <path
                  d={trailPath}
                  fill="none"
                  stroke="#6b3b14"
                  strokeWidth="3"
                  strokeDasharray="10 14"
                  strokeLinecap="round"
                  opacity="0.75"
                />
              </>
            )}
          </svg>

          {/* Stage Pins along the Floor Journey */}
          {partStages.map((stage) => {
            const coord = partInfo.pins[stage.id] || { x: 50, y: 70 };
            const isUnlocked =
              stage.implementedInBuild &&
              isStageUnlockedForHost(
                stage.id,
                hostClearedStages,
                roomSettings.adminOverride
              );
            const isSelected = roomSettings.selectedStageId === stage.id;
            const isPartnerInspected = !isHost && partnerInspectStageId === stage.id;
            const isCleared = hostClearedStages.includes(stage.id);
            const canClick = isUnlocked;

            return (
              <div
                key={stage.id}
                style={{ left: `${coord.x}%`, top: `${coord.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-auto z-20"
              >
                <button
                  type="button"
                  disabled={!canClick}
                  onClick={() => {
                    if (isHost && isUnlocked) {
                      selectStage(stage.id);
                    } else if (!isHost && isUnlocked) {
                      setPartnerInspectStageId((prev) => (prev === stage.id ? null : stage.id));
                    }
                  }}
                  title={
                    !stage.implementedInBuild
                      ? `${stage.name} — Coming Soon`
                      : !isUnlocked
                        ? 'Clear previous stage to unlock'
                        : isHost
                          ? `${stage.id} : ${stage.name}`
                          : `${stage.id} : ${stage.name} (Click to preview)`
                  }
                  className={`relative flex items-center justify-center rounded-full border-[3px] transition-all duration-150 font-pixel ${
                    isSelected
                      ? 'w-14 h-14 sm:w-18 sm:h-18 scale-110 bg-gradient-to-b from-[#fef08a] via-[#f59e0b] to-[#b45309] border-[#fffbeb] text-[#382503] shadow-[0_0_26px_rgba(251,191,36,0.9),0_6px_0_#78350f] z-20'
                      : isPartnerInspected
                        ? 'w-13 h-13 sm:w-16 sm:h-16 scale-105 bg-gradient-to-b from-[#bfdbfe] to-[#2563eb] border-white text-white shadow-[0_0_18px_rgba(59,130,246,0.8),0_5px_0_#1e3a8a]'
                        : isUnlocked
                          ? 'w-12 h-12 sm:w-15 sm:h-15 bg-gradient-to-b from-[#9A683E] to-[#5C2E18] border-[#E8D08E] text-[#fffbeb] shadow-[0_5px_0_#2a1b12,0_8px_16px_rgba(0,0,0,0.45)] hover:brightness-110 hover:-translate-y-0.5'
                          : 'w-11 h-11 sm:w-13 sm:h-13 bg-[#2c221d]/95 border-[#6b5a4e] text-[#b8a898] shadow-[0_4px_0_#140d09] opacity-90'
                  } ${canClick ? 'cursor-pointer active:translate-y-[3px]' : 'cursor-default'}`}
                >
                  {isUnlocked ? (
                    <span className="text-base sm:text-xl font-bold tracking-wider">
                      {stage.id}
                    </span>
                  ) : !stage.implementedInBuild ? (
                    <div className="flex flex-col items-center">
                      <span className="text-[9px] font-game-sub font-extrabold uppercase tracking-tighter text-amber-300/90 leading-none">
                        SOON
                      </span>
                      <span className="text-[10px] font-bold mt-0.5 leading-none">
                        {stage.id}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                      <span className="text-[10px] font-bold mt-0.5 leading-none">
                        {stage.id}
                      </span>
                    </div>
                  )}

                  {isCleared && (
                    <span
                      className="absolute -top-1 -right-1 w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#16a34a] border-2 border-[#fffbeb] text-white text-xs font-bold flex items-center justify-center shadow"
                      title="Cleared"
                    >
                      ✓
                    </span>
                  )}
                </button>

                <div
                  className={`mt-1 px-2.5 py-0.5 rounded-lg border text-center whitespace-nowrap shadow-md ${
                    isSelected
                      ? 'bg-[#F5E6C8] border-[#5C2E18] text-[#382503]'
                      : 'bg-[#261409]/90 border-[#9A7A3D]/75 text-[#f5e6c8]'
                  }`}
                >
                  <span className="text-[11px] sm:text-xs font-game-sub font-bold">
                    {stage.name}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Subtle Edge Framing Only (Keeps background sharp and vivid) */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/22 via-transparent to-black/32 pointer-events-none" />

      {/* ─── TOP BAR (Centered Part Banner without clipping 1024px–1920px PC screens) ─── */}
      <header className="relative z-20 grid grid-cols-1 lg:grid-cols-[minmax(265px,1fr)_auto_minmax(100px,1fr)] xl:grid-cols-[1fr_auto_1fr] items-start gap-2.5 lg:gap-3 w-full pointer-events-none">
        {/* Left Cell: Wooden Profile Plaque (expands up to 460px so full names stay visible) */}
        <div className="justify-self-start pointer-events-auto max-w-full">
          <div
            className="relative rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 border-[3px] border-[#382503] shadow-[0_6px_0_#1e1007,0_10px_22px_rgba(0,0,0,0.5)] w-fit min-w-[265px] max-w-[min(460px,100%)]"
            style={{
              background: 'linear-gradient(180deg, #8B5A33 0%, #68381B 55%, #4E2710 100%)',
            }}
          >
            <div className="absolute top-2 left-2 w-2.5 h-2.5 rounded-full bg-[#C4A265] border border-[#6B4E1B]" />
            <div className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#C4A265] border border-[#6B4E1B]" />

            <div className="flex items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#b45309] border-2 border-[#382503] flex items-center justify-center text-[#fffbeb] font-pixel text-lg sm:text-xl font-bold shrink-0 shadow-[inset_0_-2px_0_rgba(0,0,0,0.25)]">
                  {(username || 'P').charAt(0).toUpperCase()}
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[#fffbeb] font-bold text-base sm:text-lg xl:text-xl font-game-sub truncate max-w-[160px] sm:max-w-[220px] xl:max-w-[250px]">
                    {username || 'Player'}
                  </span>
                  <span
                    className={`text-[11px] sm:text-xs font-bold px-2 py-0.5 rounded-md font-game-sub uppercase tracking-wider shrink-0 ${
                      isHost
                        ? 'bg-[#b45309] text-[#fde68a] border border-[#fde68a]/45'
                        : 'bg-[#1d4ed8] text-white border border-blue-300/45'
                    }`}
                  >
                    {isHost ? 'HOST' : 'PARTNER'}
                  </span>
                </div>
              </div>

              <div className="bg-[#2c1507] px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-xl border border-[#8B6F3A] flex items-center gap-1.5 shadow-inner shrink-0">
                <svg className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" fill="#f59e0b" stroke="#78350f" strokeWidth="2" />
                  <circle cx="12" cy="12" r="7" fill="#fbbf24" stroke="#b45309" strokeWidth="1.2" />
                </svg>
                <span className="text-yellow-400 font-bold text-base sm:text-lg font-pixel leading-none">
                  {coins}
                </span>
              </div>
            </div>

            <div className="mt-2.5 pt-2 border-t border-[#A97B50]/45 flex items-center justify-between gap-2 text-sm sm:text-base font-game-sub">
              <span className="text-[#f5e6c8] truncate">
                Partner: <strong className="text-[#fde68a]">{partnerName}</strong>
              </span>

              {isAdminUnlockedActive && (
                <span className="px-2.5 py-0.5 rounded-md bg-purple-700/90 border border-purple-300/60 text-purple-100 text-xs font-bold uppercase tracking-wider shrink-0 shadow">
                  ADMIN UNLOCKED
                </span>
              )}
            </div>

            {isHost && isAdmin && (
              <button
                type="button"
                onClick={() => setAdminOverride(!roomSettings.adminOverride)}
                className={`mt-2.5 w-full py-1.5 px-3 rounded-xl border text-xs font-game-sub font-bold uppercase tracking-wider transition-all cursor-pointer ${
                  roomSettings.adminOverride
                    ? 'bg-purple-700 hover:bg-purple-600 text-white border-purple-300 shadow-[0_2px_0_#3b0764]'
                    : 'bg-[#2c1507] hover:bg-[#3d1f0d] text-[#fde68a] border-[#8B6F3A]'
                }`}
              >
                ADMIN MODE: {roomSettings.adminOverride ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
        </div>

        {/* Center Cell: Perfectly Centered Light Sandstone Part Banner */}
        <div className="justify-self-center flex items-center justify-center gap-2 sm:gap-3 pointer-events-auto max-w-full">
          <button
            type="button"
            onClick={() => handleSwitchPart(-1)}
            disabled={activePart <= 1}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#c26a1b] hover:bg-[#d97706] disabled:bg-[#5c4938] disabled:opacity-50 disabled:cursor-not-allowed text-[#fffbeb] font-bold text-xl border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#382503] shadow-[0_4px_0_#2a1b12] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all flex items-center justify-center font-pixel cursor-pointer shrink-0"
            title="Previous Part"
          >
            &lt;
          </button>

          <div
            className="relative px-4 py-2 sm:px-5 sm:py-2.5 xl:px-7 xl:py-3 rounded-2xl border-[3px] border-[#5C2E18] shadow-[0_5px_0_#2a1508,0_10px_24px_rgba(0,0,0,0.45)] text-center flex items-center gap-2.5 flex-wrap justify-center"
            style={{
              background: 'linear-gradient(180deg, #FAF0D7 0%, #EED8A6 55%, #DCBC78 100%)',
            }}
          >
            <div className="absolute top-1.5 left-2 w-2 h-2 rounded-full bg-[#C4A265] border border-[#7A4E2D]" />
            <div className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-[#C4A265] border border-[#7A4E2D]" />
            <span
              className="text-[#382503] font-bungee text-xs sm:text-sm xl:text-base 2xl:text-lg tracking-wider uppercase sm:whitespace-nowrap"
              style={{ textShadow: '0 1px 0 rgba(255,255,255,0.65)' }}
            >
              PART {partInfo.part} : {partInfo.title}
            </span>
            {isPartComingSoon && (
              <span className="px-2 py-0.5 rounded-md bg-[#5c2e0b] text-[#fde68a] font-game-sub text-[10px] sm:text-xs font-bold uppercase tracking-wider shrink-0">
                Coming Soon
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleSwitchPart(1)}
            disabled={activePart >= 6}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#c26a1b] hover:bg-[#d97706] disabled:bg-[#5c4938] disabled:opacity-50 disabled:cursor-not-allowed text-[#fffbeb] font-bold text-xl border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#382503] shadow-[0_4px_0_#2a1b12] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all flex items-center justify-center font-pixel cursor-pointer shrink-0"
            title="Next Part"
          >
            &gt;
          </button>
        </div>

        {/* Right Cell: Audio + Icon-Only Back to Lobby */}
        <div className="justify-self-end lg:self-start flex items-center gap-2 relative pointer-events-auto">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowVolumePopup((prev) => !prev)}
              className={`w-10 h-10 sm:w-11 sm:h-11 ${
                isMuted || volume === 0
                  ? 'bg-[#5c2e0b]'
                  : 'bg-[#b45309] hover:bg-[#d97706]'
              } border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#382503] rounded-xl flex items-center justify-center text-white shadow-[0_4px_0_#2a1b12] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all cursor-pointer`}
              title="Audio Volume"
            >
              {isMuted || volume === 0 ? (
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="22" x2="16" y1="9" y2="15" />
                  <line x1="16" x2="22" y1="9" y2="15" />
                </svg>
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              )}
            </button>

            {showVolumePopup && (
              <div className="absolute right-0 top-full mt-2 bg-[#2a1306]/95 border-2 border-[#b8944f] rounded-xl p-3 shadow-2xl flex flex-col items-center gap-2 min-w-[180px] z-50 backdrop-blur-md">
                <div className="flex items-center justify-between w-full text-xs font-bold text-amber-200 font-game-sub uppercase tracking-wider">
                  <span>Audio</span>
                  <span>{isMuted ? 'Muted' : `${volume}%`}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const nextVol = Number(e.target.value);
                    setVolume(nextVol);
                    if (isMuted && nextVol > 0) toggleMute();
                  }}
                  className="w-full accent-amber-500 cursor-pointer h-2 bg-black/60 rounded-lg"
                />
                <button
                  type="button"
                  onClick={toggleMute}
                  className="w-full text-xs font-game-sub font-bold py-1.5 bg-amber-700/80 hover:bg-amber-600 rounded-lg text-white border border-amber-900 transition-colors uppercase tracking-wider cursor-pointer"
                >
                  {isMuted ? 'Unmute' : 'Mute'}
                </button>
              </div>
            )}
          </div>

          {/* Icon-Only Back to Lobby Button */}
          <button
            type="button"
            onClick={() => setShowLobbyConfirm(true)}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#991b1b] hover:bg-[#b91c1c] border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#450a0a] text-white shadow-[0_4px_0_#2a0606] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all flex items-center justify-center cursor-pointer"
            title="Back to Lobby"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      </header>

      {/* ─── FAINT MID-SCREEN LEFT & RIGHT NAVIGATION ARROWS ─── */}
      <button
        type="button"
        onClick={() => handleSwitchPart(-1)}
        disabled={activePart <= 1}
        title="Previous Part"
        className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-20 w-11 h-16 sm:w-12 sm:h-20 rounded-2xl bg-[#241307]/28 hover:bg-[#3b1f0c]/70 disabled:opacity-0 disabled:pointer-events-none border-2 border-[#fde68a]/25 hover:border-[#fde68a]/70 text-[#fde68a]/55 hover:text-[#fde68a] font-pixel text-2xl sm:text-3xl flex items-center justify-center backdrop-blur-[1px] transition-all duration-150 cursor-pointer active:scale-95"
      >
        &lt;
      </button>
      <button
        type="button"
        onClick={() => handleSwitchPart(1)}
        disabled={activePart >= 6}
        title="Next Part"
        className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-20 w-11 h-16 sm:w-12 sm:h-20 rounded-2xl bg-[#241307]/28 hover:bg-[#3b1f0c]/70 disabled:opacity-0 disabled:pointer-events-none border-2 border-[#fde68a]/25 hover:border-[#fde68a]/70 text-[#fde68a]/55 hover:text-[#fde68a] font-pixel text-2xl sm:text-3xl flex items-center justify-center backdrop-blur-[1px] transition-all duration-150 cursor-pointer active:scale-95"
      >
        &gt;
      </button>

      {/* ─── BOTTOM BAR (Clean Right-Aligned Play CTA + Partner Stage Preview) ─── */}
      <footer className="relative z-20 flex items-center justify-between gap-3 w-full pointer-events-none">
        <div className="pointer-events-auto">
          {inspectedPartnerStage && (
            <div className="px-4 py-2 rounded-xl bg-[#2a170b]/92 border-2 border-[#9A7A3D] text-[#fef3c7] font-game-sub text-xs sm:text-sm flex items-center gap-3 shadow-lg backdrop-blur-sm">
              <span className="font-bold text-amber-300">
                Stage {inspectedPartnerStage.id}: {inspectedPartnerStage.name}
              </span>
              <span className="text-[#d6b88d]">• {inspectedPartnerStage.maxBlocks} Blocks</span>
              <span className="text-[#d6b88d]">• {formatMiniClock(inspectedPartnerStage.dungeonTime)}</span>
              <button
                type="button"
                onClick={() => setPartnerInspectStageId(null)}
                className="text-amber-300/80 hover:text-white font-bold cursor-pointer"
                title="Close preview"
              >
                ✕
              </button>
            </div>
          )}
        </div>

        <div className="pointer-events-auto">
          {isHost ? (
            <button
              type="button"
              disabled={!isSelectedUnlocked || isPartComingSoon}
              onClick={openStagePrep}
              className={`px-10 sm:px-14 py-3 rounded-2xl font-bungee text-base sm:text-lg uppercase tracking-wider border-b-[4px] border-r-[4px] border-t-2 border-l-2 transition-all ${
                isSelectedUnlocked && !isPartComingSoon
                  ? 'bg-gradient-to-b from-[#f97316] to-[#c2410c] hover:from-[#fb923c] hover:to-[#ea580c] text-white border-[#431407] shadow-[0_5px_0_#2a0e05] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none cursor-pointer'
                  : 'bg-[#57534e]/90 text-[#e7e5e4] border-[#292524] opacity-80 cursor-not-allowed'
              }`}
              style={{ textShadow: '2px 2px 0px #000' }}
            >
              {isPartComingSoon ? 'COMING SOON' : isSelectedUnlocked ? 'PLAY' : 'SELECT STAGE'}
            </button>
          ) : (
            <div
              className="px-7 py-3 rounded-2xl font-game-sub font-bold text-xs sm:text-sm uppercase tracking-wider bg-[#3d2516]/90 text-[#f5e6c8] border-2 border-[#9A7A3D] shadow-md"
              title="Only the room host can launch a stage"
            >
              {selectedStage
                ? `Selected: Stage ${selectedStage.id} (${selectedStage.name})`
                : 'Waiting for Host...'}
            </div>
          )}
        </div>
      </footer>

      {/* ─── STAGE PREP SCROLL MODAL ─── */}
      <StagePrepModal />

      {/* ─── BACK TO LOBBY CONFIRMATION MODAL ─── */}
      {showLobbyConfirm && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center backdrop-blur-sm p-4 font-game-body">
          <div className="bg-[#3d1f0f] border-[6px] border-[#1a0b05] rounded-2xl p-2 shadow-[0_15px_0_rgba(0,0,0,0.8),0_25px_50px_rgba(0,0,0,0.9)] max-w-md w-full mx-auto animate-in fade-in zoom-in duration-200">
            <div className="bg-[#fef3c7] border-[4px] border-[#5c2e16] rounded-xl p-6 sm:p-8 relative overflow-hidden flex flex-col items-center gap-5">
              <div className="relative z-10 w-full flex flex-col items-center gap-3 text-center">
                <div className="w-12 h-12 rounded-full bg-red-100 border-2 border-red-800 flex items-center justify-center text-red-800">
                  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                </div>
                <h3 className="text-lg sm:text-xl text-red-800 font-bold font-bungee uppercase tracking-wide">
                  Back to Lobby?
                </h3>
                <p className="text-center text-sm sm:text-base text-[#5c2e0b] font-game-body font-medium leading-relaxed">
                  Are you sure you want to return to the waiting lobby? <strong>Both you and your partner</strong> will leave Stage Select.
                </p>
              </div>
              <div className="relative z-10 grid grid-cols-2 gap-3 sm:gap-4 w-full pt-2 items-stretch font-game-sub">
                <button
                  type="button"
                  onClick={() => setShowLobbyConfirm(false)}
                  className="w-full min-h-[46px] px-3 py-2.5 bg-[#78716c] hover:bg-[#57534e] text-white font-bold rounded-xl border-b-[4px] border-r-[4px] border-t-2 border-l-2 border-[#292524] shadow-[0_4px_0_#1c1917] active:translate-y-[2px] active:border-b-0 active:border-r-0 active:shadow-none transition-all text-sm uppercase tracking-wider cursor-pointer flex items-center justify-center whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLobbyConfirm(false);
                    leaveStage();
                  }}
                  className="w-full min-h-[46px] px-3 py-2.5 bg-[#991b1b] hover:bg-[#b91c1c] text-white font-bold rounded-xl border-b-[4px] border-r-[4px] border-t-2 border-l-2 border-[#450a0a] shadow-[0_4px_0_#2a0606] active:translate-y-[2px] active:border-b-0 active:border-r-0 active:shadow-none transition-all text-sm uppercase tracking-wider cursor-pointer flex items-center justify-center whitespace-nowrap"
                >
                  Lobby
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowLobbyConfirm(false);
                  leaveRoom();
                }}
                className="relative z-10 -mt-1 text-xs font-game-sub font-bold text-red-900/80 hover:text-red-700 underline underline-offset-4 uppercase tracking-wider cursor-pointer"
              >
                Or Leave Room Completely
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
