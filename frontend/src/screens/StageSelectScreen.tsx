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
 * สร้าง SVG Path เส้นทางเดินบนพื้นห้องโถงจากด้านหน้าจอ โค้งผ่านหมุดด่าน แล้วมุ่งเข้าสู่ประตูโถงตรงกลาง (x=500, y=490)
 */
function buildChamberJourneyPath(points: { x: number; y: number }[]): string {
  const doorway = { px: 500, py: 492 };
  if (points.length === 0) return '';

  const scaled = points.map((p) => ({ px: p.x * 10, py: p.y * 10 }));
  const first = scaled[0];
  const entry = { px: Math.max(280, first.px - 65), py: 955 };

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
  const [showVolumePopup, setShowVolumePopup] = useState(false);

  // ซิงค์ Part ที่แสดงผลเมื่อ Host กดเลือกหมุดด่านใหม่ (ตาม React Render-time State Sync)
  if (roomSettings.selectedStageId !== prevSelectedId) {
    setPrevSelectedId(roomSettings.selectedStageId);
    if (selectedStage && selectedStage.part !== activePart) {
      setActivePart(selectedStage.part);
    }
  }

  const partInfo = PART_INFO[activePart] || PART_INFO[1];
  const partStages = STAGES.filter((s) => s.part === activePart);
  const trailPoints = partStages
    .map((s) => partInfo.pins[s.id])
    .filter((p): p is { x: number; y: number } => Boolean(p));
  const trailPath = buildChamberJourneyPath(trailPoints);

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

  return (
    <div className="relative w-full min-h-screen flex flex-col justify-between overflow-hidden select-none p-3 sm:p-5 md:p-6 font-game-body bg-[#2a180b]">
      {/* Tomb Hallway Background */}
      <img
        src="/ui/stage_select_bg.jpg?v=2"
        alt=""
        className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none brightness-[1.07] contrast-[1.06]"
      />
      {/* Subtle Edge Framing Only (Keeps background sharp and vivid) */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/22 via-transparent to-black/32 pointer-events-none" />

      {/* ─── FLOOR-TO-DOORWAY JOURNEY PATH & STAGE PINS ─── */}
      <div className="absolute inset-0 z-10 pointer-events-none">
        {/* Perspective Winding Floor Path Leading Straight Into the Central Tomb Doorway */}
        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]"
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
          <ellipse cx="500" cy="495" rx="72" ry="42" fill="url(#doorwayGlow)" />

          {trailPath && (
            <>
              {/* Outer dark earth edge */}
              <path
                d={trailPath}
                fill="none"
                stroke="#3b1f0c"
                strokeWidth="34"
                strokeLinecap="round"
                opacity="0.55"
              />
              {/* Warm terracotta border */}
              <path
                d={trailPath}
                fill="none"
                stroke="#8a5021"
                strokeWidth="25"
                strokeLinecap="round"
                opacity="0.82"
              />
              {/* Bright sandstone trail */}
              <path
                d={trailPath}
                fill="none"
                stroke="url(#sandRoadFill)"
                strokeWidth="16"
                strokeLinecap="round"
              />
              {/* Stepping dashes leading into the room doorway */}
              <path
                d={trailPath}
                fill="none"
                stroke="#6b3b14"
                strokeWidth="3.5"
                strokeDasharray="10 14"
                strokeLinecap="round"
                opacity="0.75"
              />
            </>
          )}
        </svg>

        {/* Stage Pins along the Floor Journey */}
        {partStages.map((stage) => {
          const coord = partInfo.pins[stage.id] || { x: 50, y: 68 };
          const isUnlocked =
            stage.implementedInBuild &&
            isStageUnlockedForHost(
              stage.id,
              hostClearedStages,
              roomSettings.adminOverride
            );
          const isSelected = roomSettings.selectedStageId === stage.id;
          const isCleared = hostClearedStages.includes(stage.id);
          const canClick = isHost && isUnlocked;

          return (
            <div
              key={stage.id}
              style={{ left: `${coord.x}%`, top: `${coord.y}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-auto"
            >
              <button
                type="button"
                disabled={!canClick}
                onClick={() => {
                  if (canClick) selectStage(stage.id);
                }}
                title={
                  !stage.implementedInBuild
                    ? `${stage.name} — Coming Soon`
                    : !isUnlocked
                      ? 'Clear previous stage to unlock'
                      : `${stage.id} : ${stage.name}`
                }
                className={`relative flex items-center justify-center rounded-full border-[3px] transition-all duration-150 font-pixel ${
                  isSelected
                    ? 'w-16 h-16 sm:w-20 sm:h-20 scale-110 bg-gradient-to-b from-[#fef08a] via-[#f59e0b] to-[#b45309] border-[#fffbeb] text-[#382503] shadow-[0_0_26px_rgba(251,191,36,0.9),0_6px_0_#78350f] z-20'
                    : isUnlocked
                      ? 'w-13 h-13 sm:w-16 sm:h-16 bg-gradient-to-b from-[#9A683E] to-[#5C2E18] border-[#E8D08E] text-[#fffbeb] shadow-[0_5px_0_#2a1b12,0_8px_16px_rgba(0,0,0,0.45)] hover:brightness-110 hover:-translate-y-0.5'
                      : 'w-12 h-12 sm:w-14 sm:h-14 bg-[#2c221d]/95 border-[#6b5a4e] text-[#b8a898] shadow-[0_4px_0_#140d09] opacity-90'
                } ${canClick ? 'cursor-pointer active:translate-y-[3px]' : 'cursor-default'}`}
              >
                {isUnlocked ? (
                  <span className="text-lg sm:text-2xl font-bold tracking-wider">
                    {stage.id}
                  </span>
                ) : (
                  <div className="flex flex-col items-center">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="15"
                      height="15"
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
                className={`mt-1.5 px-2.5 py-0.5 rounded-lg border text-center whitespace-nowrap shadow-md ${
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

      {/* ─── TOP BAR (3-Column Grid Ensures Part Banner Is Mathematically Centered!) ─── */}
      <header className="relative z-20 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-start gap-3 w-full pointer-events-none">
        {/* Left Cell: Enlarged Wooden Profile Plaque */}
        <div className="justify-self-start pointer-events-auto">
          <div
            className="relative rounded-2xl px-4.5 py-3.5 sm:px-5 sm:py-4 border-[3px] border-[#382503] shadow-[0_6px_0_#1e1007,0_10px_22px_rgba(0,0,0,0.5)] min-w-[285px] sm:min-w-[345px]"
            style={{
              background: 'linear-gradient(180deg, #8B5A33 0%, #68381B 55%, #4E2710 100%)',
            }}
          >
            <div className="absolute top-2 left-2 w-2.5 h-2.5 rounded-full bg-[#C4A265] border border-[#6B4E1B]" />
            <div className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#C4A265] border border-[#6B4E1B]" />

            <div className="flex items-center justify-between gap-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-[#b45309] border-2 border-[#382503] flex items-center justify-center text-[#fffbeb] font-pixel text-xl sm:text-2xl font-bold shrink-0 shadow-[inset_0_-2px_0_rgba(0,0,0,0.25)]">
                  {(username || 'P').charAt(0).toUpperCase()}
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[#fffbeb] font-bold text-lg sm:text-xl font-game-sub truncate max-w-[140px] sm:max-w-[165px]">
                    {username || 'Player'}
                  </span>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-md font-game-sub uppercase tracking-wider shrink-0 ${
                      isHost
                        ? 'bg-[#b45309] text-[#fde68a] border border-[#fde68a]/45'
                        : 'bg-[#1d4ed8] text-white border border-blue-300/45'
                    }`}
                  >
                    {isHost ? 'HOST' : 'PARTNER'}
                  </span>
                </div>
              </div>

              <div className="bg-[#2c1507] px-3.5 py-1.5 rounded-xl border border-[#8B6F3A] flex items-center gap-2 shadow-inner shrink-0">
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" fill="#f59e0b" stroke="#78350f" strokeWidth="2" />
                  <circle cx="12" cy="12" r="7" fill="#fbbf24" stroke="#b45309" strokeWidth="1.2" />
                </svg>
                <span className="text-yellow-400 font-bold text-lg sm:text-xl font-pixel leading-none">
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

        {/* Center Cell: Perfectly Centered Light Sandstone Part Banner (Title Only!) */}
        <div className="justify-self-center flex items-center justify-center gap-2.5 sm:gap-3 pointer-events-auto">
          <button
            type="button"
            onClick={() => handleSwitchPart(-1)}
            disabled={activePart <= 1}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#c26a1b] hover:bg-[#d97706] disabled:bg-[#5c4938] disabled:opacity-50 disabled:cursor-not-allowed text-[#fffbeb] font-bold text-xl border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#382503] shadow-[0_4px_0_#2a1b12] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all flex items-center justify-center font-pixel cursor-pointer"
            title="Previous Part"
          >
            &lt;
          </button>

          <div
            className="relative px-6 py-2.5 sm:px-8 sm:py-3 rounded-2xl border-[3px] border-[#5C2E18] shadow-[0_5px_0_#2a1508,0_10px_24px_rgba(0,0,0,0.45)] text-center"
            style={{
              background: 'linear-gradient(180deg, #FAF0D7 0%, #EED8A6 55%, #DCBC78 100%)',
            }}
          >
            <div className="absolute top-1.5 left-2 w-2 h-2 rounded-full bg-[#C4A265] border border-[#7A4E2D]" />
            <div className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-[#C4A265] border border-[#7A4E2D]" />
            <span
              className="text-[#382503] font-bungee text-sm sm:text-base md:text-lg tracking-wider uppercase whitespace-nowrap"
              style={{ textShadow: '0 1px 0 rgba(255,255,255,0.65)' }}
            >
              PART {partInfo.part} : {partInfo.title}
            </span>
          </div>

          <button
            type="button"
            onClick={() => handleSwitchPart(1)}
            disabled={activePart >= 6}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#c26a1b] hover:bg-[#d97706] disabled:bg-[#5c4938] disabled:opacity-50 disabled:cursor-not-allowed text-[#fffbeb] font-bold text-xl border-b-[3px] border-r-[3px] border-t-2 border-l-2 border-[#382503] shadow-[0_4px_0_#2a1b12] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none transition-all flex items-center justify-center font-pixel cursor-pointer"
            title="Next Part"
          >
            &gt;
          </button>
        </div>

        {/* Right Cell: Audio + Icon-Only Back to Lobby */}
        <div className="justify-self-end flex items-center gap-2 relative pointer-events-auto">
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
            onClick={leaveStage}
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

      {/* ─── BOTTOM BAR (Clean Right-Aligned Play CTA with Consistent Rounded-2xl Corners & No Arrow) ─── */}
      <footer className="relative z-20 flex items-center justify-end w-full pointer-events-none">
        <div className="pointer-events-auto">
          {isHost ? (
            <button
              type="button"
              disabled={!isSelectedUnlocked}
              onClick={openStagePrep}
              className={`px-10 sm:px-14 py-3 rounded-2xl font-bungee text-base sm:text-lg uppercase tracking-wider border-b-[4px] border-r-[4px] border-t-2 border-l-2 transition-all ${
                isSelectedUnlocked
                  ? 'bg-gradient-to-b from-[#f97316] to-[#c2410c] hover:from-[#fb923c] hover:to-[#ea580c] text-white border-[#431407] shadow-[0_5px_0_#2a0e05] active:translate-y-[3px] active:border-b-0 active:border-r-0 active:shadow-none cursor-pointer'
                  : 'bg-[#57534e]/90 text-[#e7e5e4] border-[#292524] opacity-75 cursor-not-allowed'
              }`}
              style={{ textShadow: '2px 2px 0px #000' }}
            >
              PLAY
            </button>
          ) : (
            <div
              className="px-7 py-3 rounded-2xl font-game-sub font-bold text-xs sm:text-sm uppercase tracking-wider bg-[#3d2516]/90 text-[#f5e6c8] border-2 border-[#9A7A3D] shadow-md"
              title="Only the room host can launch a stage"
            >
              {selectedStage ? `Selected: Stage ${selectedStage.id}` : 'Waiting for Host...'}
            </div>
          )}
        </div>
      </footer>

      {/* ─── STAGE PREP SCROLL MODAL ─── */}
      <StagePrepModal />
    </div>
  );
}
