import { useEffect, useRef, useState } from 'react';
import { useSocketStore } from '../store/useSocketStore';
import { getStageById } from '../config/stages';

/**
 * โมดอลเตรียมความพร้อมก่อนเข้าด่าน (Stage Prep Scroll Modal):
 * - ล็อกปุ่ม START STAGE ของหัวห้องจนกว่า Partner จะกด READY
 * - รองรับการสลับบทบาทเริ่มต้น (DRIVER <-> NAVIGATOR) ก่อนเริ่มเกม (เมื่อสลับจะรีเซ็ตสถานะ READY ให้ยืนยันใหม่)
 * - มีกล่องแชตขนาดเล็ก (TEAM CHAT) สำหรับพูดคุยตกลงบทบาทและแผนการเล่นก่อนเริ่มด่าน
 */
export default function StagePrepModal() {
  const {
    isStagePrepOpen,
    roomSettings,
    players,
    username,
    role,
    prepReady,
    prepChatMessages,
    closeStagePrep,
    togglePrepReady,
    swapInitialRoles,
    sendPrepChat,
    startGame,
  } = useSocketStore();

  const [chatInput, setChatInput] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const stage = getStageById(roomSettings.selectedStageId);

  useEffect(() => {
    if (isStagePrepOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isStagePrepOpen, prepChatMessages.length]);

  if (!isStagePrepOpen || !stage) return null;

  const isHost = players.length > 0 ? players[0].username === username : role === 'driver';
  const hostName = players.length > 0 ? players[0].username : isHost ? username : 'Host';
  const partnerPlayer = players.find((p) => p.username !== hostName);
  const partnerName = partnerPlayer?.username || 'Partner';

  const hostRole = roomSettings.hostInitialRole ?? 'driver';
  const partnerRole = hostRole === 'driver' ? 'navigator' : 'driver';

  const isSelfReady = prepReady.includes(username);
  const isPartnerReady = partnerPlayer ? prepReady.includes(partnerPlayer.username) : false;

  const formatClock = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  };

  // สัดส่วนเวลาต่อ 1 รอบบทบาท เทียบกับเวลาทั้งด่าน (ใช้วาดวงแหวน Role Swap)
  const swapSharePct = Math.min(
    100,
    Math.max(5, Math.round((stage.defaultSwapTime / Math.max(1, stage.dungeonTime)) * 100))
  );

  const handleSendChat = () => {
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    sendPrepChat(trimmed);
    setChatInput('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-center overflow-y-auto p-3 sm:p-4 font-game-body"
      onClick={() => {
        if (isHost) closeStagePrep();
      }}
    >
      <div
        className="relative w-[min(96vw,1000px)] my-auto mx-auto animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute -inset-3 bg-[#f59e0b]/15 rounded-3xl blur-2xl pointer-events-none" />

        {/* Wooden dowel — top */}
        <div
          className="relative z-10 mx-3 h-5 sm:h-6 2xl:h-7 rounded-t-md"
          style={{
            background: 'linear-gradient(180deg, #8B5E3C 0%, #6B3F1F 40%, #5C2E18 100%)',
            borderTop: '2.5px solid #A97B50',
            borderLeft: '2.5px solid #7A4E2D',
            borderRight: '2.5px solid #4A2510',
            boxShadow: '0 2px 6px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.2)',
          }}
        >
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, transparent, transparent 8px, rgba(0,0,0,0.15) 8px, rgba(0,0,0,0.15) 9px)',
            }}
          />
          <div className="absolute top-1/2 -translate-y-1/2 left-3.5 w-3 h-3 rounded-full bg-[#C4A265] border border-[#8B6F3A] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]" />
          <div className="absolute top-1/2 -translate-y-1/2 right-3.5 w-3 h-3 rounded-full bg-[#C4A265] border border-[#8B6F3A] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]" />
        </div>

        {/* Parchment body */}
        <div
          className="relative z-10 mx-1.5 px-5 sm:px-8 2xl:px-10 py-4 sm:py-5 2xl:py-7"
          style={{
            background: 'linear-gradient(170deg, #F5E6C8 0%, #EDD9A3 30%, #E8D08E 60%, #DBBF78 100%)',
            borderLeft: '4px solid #B8944F',
            borderRight: '4px solid #9A7A3D',
            boxShadow:
              'inset 0 0 35px rgba(139, 99, 49, 0.2), inset 0 0 70px rgba(139, 99, 49, 0.1), 4px 0 10px rgba(0,0,0,0.25), -4px 0 10px rgba(0,0,0,0.25), 0 8px 20px rgba(0,0,0,0.38)',
          }}
        >
          {isHost && (
            <button
              type="button"
              onClick={closeStagePrep}
              title="Close"
              className="absolute top-4 right-5 text-[#8B5E3C] hover:text-[#C4553A] active:translate-y-0.5 transition-all text-2xl sm:text-3xl font-bold leading-none p-1.5 cursor-pointer"
              style={{ textShadow: '1px 1px 0 rgba(0,0,0,0.15)' }}
            >
              ✕
            </button>
          )}

          <div className="flex flex-col gap-3.5 2xl:gap-5">
            {/* Stage Header */}
            <div className="flex flex-col items-center text-center gap-1 px-4">
              <div className="flex items-center gap-2.5 justify-center">
                <span className="px-3 py-0.5 sm:py-1 rounded-md bg-[#5c2e0b] text-[#fde68a] text-xs sm:text-sm font-game-sub font-bold uppercase tracking-wider shadow-sm">
                  STAGE {stage.id}
                </span>
                {stage.isTutorial && (
                  <span className="px-3 py-0.5 sm:py-1 rounded-md bg-[#047857] text-white text-xs sm:text-sm font-game-sub font-bold uppercase tracking-wider shadow-sm">
                    TUTORIAL
                  </span>
                )}
              </div>
              <h3
                className="text-xl sm:text-2xl 2xl:text-4xl font-bungee text-[#4a2408] uppercase tracking-wide mt-0.5"
                style={{ textShadow: '1px 1px 0 rgba(255,255,255,0.45)' }}
              >
                {stage.name}
              </h3>
            </div>

            {/* Header Divider — separates stage title from content */}
            <div className="w-full flex items-center gap-3 -mt-1">
              <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[#9A7A3D] to-transparent opacity-70" />
              <div className="w-2 h-2 rotate-45 bg-[#8B6F3A] opacity-80" />
              <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[#9A7A3D] to-transparent opacity-70" />
            </div>

            {/* 2-Column Content: Left (Stats + Starting Roles + Role Swap) | Right (Mini Team Chat) */}
            <div className="grid grid-cols-1 md:grid-cols-[1.26fr_1fr] gap-5 items-stretch">
              {/* LEFT COLUMN: Mission Stats & Starting Roles */}
              <div className="flex flex-col justify-between gap-4">
                {/* Mission Stats (Layout H): Blocks hero card -> Time Limit gauge ring -> Role Swap mini gauge (share of stage time per turn) */}
                <div className="grid grid-cols-[1.2fr_1fr_0.85fr] gap-3 items-center font-game-sub">
                  {/* 1. PRIMARY HERO: BLOCKS */}
                  <div
                    className="rounded-xl px-3 py-3 sm:py-3.5 flex flex-col items-center justify-center border-2 border-[#d97706] relative overflow-hidden"
                    style={{
                      background: 'linear-gradient(180deg, #4a2511 0%, #2b1407 100%)',
                      boxShadow:
                        '0 4px 10px rgba(43, 20, 7, 0.32), inset 0 1px 0 rgba(253, 230, 138, 0.28)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 text-[#fde68a] text-[11px] sm:text-xs font-bold uppercase tracking-wider">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="text-[#fbbf24] shrink-0"
                      >
                        <rect width="18" height="18" x="3" y="3" rx="2" />
                        <path d="M3 9h18" />
                        <path d="M9 21V9" />
                      </svg>
                      <span>Blocks</span>
                    </div>
                    <span
                      className="text-3xl sm:text-4xl font-bold text-[#fbbf24] font-pixel leading-none mt-1.5"
                      style={{ textShadow: '0 2px 0 rgba(0,0,0,0.65)' }}
                    >
                      {stage.maxBlocks}
                    </span>
                  </div>

                  {/* 2. SECONDARY: TIME LIMIT GAUGE (full ring = whole stage time) */}
                  <div className="flex justify-center">
                    <div
                      className="relative w-[84px] h-[84px] sm:w-[92px] sm:h-[92px] rounded-full shadow-sm"
                      style={{ background: 'conic-gradient(#0f766e 0 100%)' }}
                      title={`Stage time limit: ${formatClock(stage.dungeonTime)}`}
                    >
                      <div className="absolute inset-[6px] sm:inset-[7px] rounded-full bg-[#f8ecd4] flex flex-col items-center justify-center">
                        <span className="text-lg sm:text-xl font-bold text-[#064e3b] font-pixel leading-none">
                          {formatClock(stage.dungeonTime)}
                        </span>
                        <span className="text-[9px] sm:text-[10px] text-[#0f766e] font-bold uppercase tracking-wider mt-1">
                          Time Limit
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 3. TERTIARY: ROLE SWAP MINI GAUGE (filled share = swap interval / stage time) */}
                  <div className="flex justify-center">
                    <div
                      className="relative w-[66px] h-[66px] sm:w-[72px] sm:h-[72px] rounded-full"
                      style={{
                        background: `conic-gradient(#b8944f 0 ${swapSharePct}%, #e7ce96 ${swapSharePct}% 100%)`,
                      }}
                      title={`Roles swap every ${formatClock(stage.defaultSwapTime)}`}
                    >
                      <div className="absolute inset-[5px] rounded-full bg-[#efdcae] flex flex-col items-center justify-center">
                        <span className="text-sm sm:text-base font-bold text-[#5c2e0b] font-pixel leading-none">
                          {formatClock(stage.defaultSwapTime)}
                        </span>
                        <span className="text-[8px] sm:text-[9px] text-[#7c532b] font-bold uppercase tracking-wider mt-0.5">
                          Swap
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Starting Roles Section + Pre-game Swap Button */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs sm:text-sm font-bold text-[#7c532b] font-game-sub uppercase tracking-wider">
                      Starting Roles
                    </span>
                    {isHost ? (
                      <button
                        type="button"
                        onClick={swapInitialRoles}
                        className="px-3.5 py-1.5 rounded-lg bg-[#5c2e0b] hover:bg-[#7a3f12] text-[#fde68a] border border-[#382503] shadow-[0_2px_0_#2a1b12] active:translate-y-[2px] active:shadow-none text-xs sm:text-sm font-game-sub font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                        title="Swap starting Driver & Navigator roles"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="m16 3 4 4-4 4" />
                          <path d="M20 7H4" />
                          <path d="m8 21-4-4 4-4" />
                          <path d="M4 17h16" />
                        </svg>
                        <span>Swap Roles</span>
                      </button>
                    ) : (
                      <span className="text-xs sm:text-sm text-[#7c532b] font-game-sub font-semibold">
                        Host can swap roles
                      </span>
                    )}
                  </div>

                  {/* Host Card */}
                  <div
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 2xl:py-3.5 rounded-2xl border-2 border-[#5c2e0b]/45 shadow-sm"
                    style={{
                      background:
                        'linear-gradient(135deg, rgba(248,228,190,0.95) 0%, rgba(228,200,150,0.95) 100%)',
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 2xl:w-12 2xl:h-12 rounded-xl bg-[#b45309] border-2 border-[#5c2e0b] flex items-center justify-center text-white text-lg 2xl:text-xl font-bold font-pixel shrink-0">
                        {hostName.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex flex-col items-start min-w-0">
                        <div className="flex items-center gap-1.5 max-w-full">
                          <span className="text-xl 2xl:text-[26px] font-bold text-[#382503] uppercase tracking-wider font-pixel leading-none truncate max-w-[165px] sm:max-w-[215px]">
                            {hostName}
                          </span>
                          {hostName === username && (
                            <span className="px-1.5 py-0.5 rounded bg-[#5c2e0b]/15 text-[#5c2e0b] font-game-sub text-[10px] font-bold uppercase shrink-0">
                              YOU
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-[#7c532b] font-game-sub font-semibold uppercase tracking-wide mt-0.5">
                          Room Host
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end">
                      <span
                        className={`px-3 py-1 2xl:px-3.5 2xl:py-1.5 rounded-lg border-2 text-[#fffbeb] font-bungee text-xs sm:text-sm uppercase tracking-wider whitespace-nowrap shadow-sm ${
                          hostRole === 'driver'
                            ? 'bg-[#c2410c] border-[#7c2d12]'
                            : 'bg-[#0369a1] border-[#082f49]'
                        }`}
                      >
                        {hostRole === 'driver' ? 'DRIVER' : 'NAVIGATOR'}
                      </span>
                      <span className="text-[11px] text-[#7c532b] font-game-sub font-bold mt-0.5 whitespace-nowrap">
                        {hostRole === 'driver' ? 'Code & Goal Vision' : 'Maze Wall Vision'}
                      </span>
                    </div>
                  </div>

                  {/* Partner Card */}
                  <div
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 2xl:py-3.5 rounded-2xl border-2 border-[#5c2e0b]/45 shadow-sm"
                    style={{
                      background:
                        'linear-gradient(135deg, rgba(248,228,190,0.95) 0%, rgba(228,200,150,0.95) 100%)',
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 2xl:w-12 2xl:h-12 rounded-xl bg-[#2B6CB0] border-2 border-[#1A365D] flex items-center justify-center text-white text-lg 2xl:text-xl font-bold font-pixel shrink-0">
                        {partnerName.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex flex-col items-start min-w-0">
                        <div className="flex items-center gap-1.5 max-w-full">
                          <span className="text-xl 2xl:text-[26px] font-bold text-[#382503] uppercase tracking-wider font-pixel leading-none truncate max-w-[165px] sm:max-w-[215px]">
                            {partnerName}
                          </span>
                          {partnerName === username && (
                            <span className="px-1.5 py-0.5 rounded bg-[#2B6CB0]/15 text-[#1A365D] font-game-sub text-[10px] font-bold uppercase shrink-0">
                              YOU
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-[#2B6CB0] font-game-sub font-semibold uppercase tracking-wide mt-0.5">
                          Partner
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end">
                      <span
                        className={`px-3 py-1 2xl:px-3.5 2xl:py-1.5 rounded-lg border-2 text-[#fffbeb] font-bungee text-xs sm:text-sm uppercase tracking-wider whitespace-nowrap shadow-sm ${
                          partnerRole === 'driver'
                            ? 'bg-[#c2410c] border-[#7c2d12]'
                            : 'bg-[#0369a1] border-[#082f49]'
                        }`}
                      >
                        {partnerRole === 'driver' ? 'DRIVER' : 'NAVIGATOR'}
                      </span>
                      <span className="text-[11px] text-[#7c532b] font-game-sub font-bold mt-0.5 whitespace-nowrap">
                        {partnerRole === 'driver' ? 'Code & Goal Vision' : 'Maze Wall Vision'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Compact Pre-Stage Team Chat (aligned flush top-to-bottom with Left Column on md+) */}
              <div className="relative min-h-[240px]">
                <div className="md:absolute md:inset-0 h-full max-h-[270px] md:max-h-none bg-[#2a170b]/95 border-2 border-[#5c2e0b] rounded-2xl p-3.5 2xl:p-4 flex flex-col justify-between shadow-inner">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#8B5E3C]/40 shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="text-xs sm:text-sm font-game-sub font-bold uppercase tracking-wider text-[#fde68a]">
                        Team Chat
                      </span>
                    </div>
                    <span className="text-[11px] sm:text-xs font-game-sub text-[#d6b88d]">
                      Plan roles before start
                    </span>
                  </div>

                  {/* Messages List */}
                  <div
                    className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0"
                    style={{ scrollbarWidth: 'thin', scrollbarColor: '#8B5E3C transparent' }}
                  >
                    {prepChatMessages.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-center px-4 text-xs sm:text-sm text-[#b89b74] italic">
                        Discuss who starts as Driver or Navigator here...
                      </div>
                    ) : (
                      prepChatMessages.map((m, idx) => {
                        const isMe = m.sender === username;
                        return (
                          <div
                            key={`${m.timestamp}-${idx}`}
                            className={`px-3 py-2 rounded-xl text-xs sm:text-sm break-words border ${
                              isMe
                                ? 'bg-[#3d2310] border-[#b45309]/60 text-[#fffbeb] ml-3'
                                : 'bg-[#192838] border-sky-600/45 text-sky-100 mr-3'
                            }`}
                          >
                            <span
                              className={`font-game-sub font-bold uppercase text-[10px] sm:text-[11px] block ${
                                isMe ? 'text-amber-300' : 'text-sky-300'
                              }`}
                            >
                              {m.sender}
                            </span>
                            <span className="leading-snug">{m.text}</span>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat Input */}
                  <div className="mt-2.5 pt-2 border-t border-[#8B5E3C]/35 flex items-center gap-2 shrink-0">
                    <input
                      type="text"
                      maxLength={200}
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSendChat();
                        }
                      }}
                      placeholder="Message teammate..."
                      className="flex-1 min-w-0 bg-[#170c05] border border-[#7A4E2D] focus:border-amber-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-[#fffbeb] placeholder:text-[#9c7e5a] outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSendChat}
                      disabled={!chatInput.trim()}
                      className="px-4 py-2 rounded-xl bg-[#b45309] hover:bg-[#d97706] disabled:bg-[#5c4330] disabled:opacity-50 text-[#fffbeb] text-xs sm:text-sm font-game-sub font-bold uppercase border border-[#382503] cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      Send
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Divider */}
            <div className="w-full flex items-center gap-3">
              <div className="flex-1 h-0.5 bg-gradient-to-r from-transparent via-[#9A7A3D] to-transparent opacity-60" />
              <div className="w-2.5 h-2.5 rotate-45 bg-[#8B6F3A] opacity-80" />
              <div className="flex-1 h-0.5 bg-gradient-to-r from-transparent via-[#9A7A3D] to-transparent opacity-60" />
            </div>

            {/* Action Footer (Host START STAGE strictly requires Partner READY!) */}
            {isHost ? (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <div
                  className={`px-4 py-2.5 rounded-xl border-2 text-xs sm:text-sm font-game-sub font-bold uppercase tracking-wider flex items-center gap-2.5 ${
                    isPartnerReady
                      ? 'bg-[#dcfce7] border-[#15803d] text-[#166534]'
                      : 'bg-[#fef3c7]/80 border-[#b45309]/40 text-[#7c532b]'
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      isPartnerReady ? 'bg-[#16a34a]' : 'bg-[#d97706] animate-pulse'
                    }`}
                  />
                  <span>
                    {partnerName}: {isPartnerReady ? 'READY ✓' : 'WAITING FOR READY...'}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!isPartnerReady}
                  onClick={() => {
                    if (isPartnerReady) startGame(stage.id);
                  }}
                  title={
                    isPartnerReady
                      ? 'Start the stage'
                      : `Wait for ${partnerName} to press READY`
                  }
                  className="w-full sm:w-auto bg-[#b45309] hover:bg-[#d97706] disabled:bg-[#8B6F3A] disabled:border-[#5c3d1e] disabled:text-[#e7dcc4] disabled:opacity-60 disabled:shadow-none disabled:cursor-not-allowed text-[#fffbeb] font-bold text-base sm:text-lg px-11 py-3 rounded-2xl border-b-[4px] border-r-[4px] border-t-2 border-l-2 border-[#382503] shadow-[0_4px_0px_#2a1b12] active:translate-y-[4px] active:border-b-0 active:border-r-0 active:shadow-none transition-all uppercase tracking-wide font-bungee cursor-pointer"
                  style={{ textShadow: '2px 2px 0px #000' }}
                >
                  START STAGE
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <span className="text-xs sm:text-sm font-game-sub font-bold text-[#7c532b] uppercase tracking-wider">
                  {isSelfReady ? 'Ready! Waiting for host to launch...' : 'Confirm when ready to explore'}
                </span>
                <button
                  type="button"
                  onClick={() => togglePrepReady()}
                  className={`w-full sm:w-auto px-11 py-3 rounded-2xl font-bold text-base sm:text-lg border-b-[4px] border-r-[4px] border-t-2 border-l-2 active:translate-y-[4px] active:border-b-0 active:border-r-0 active:shadow-none transition-all uppercase tracking-wider font-bungee cursor-pointer ${
                    isSelfReady
                      ? 'bg-[#15803d] hover:bg-[#16a34a] text-white border-[#052e16] shadow-[0_4px_0px_#052e16]'
                      : 'bg-[#b45309] hover:bg-[#d97706] text-[#fffbeb] border-[#382503] shadow-[0_4px_0px_#2a1b12]'
                  }`}
                  style={{ textShadow: '1.5px 1.5px 0px #000' }}
                >
                  {isSelfReady ? 'READY ✓' : 'READY'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Wooden dowel — bottom */}
        <div
          className="relative z-10 mx-3 h-5 sm:h-6 2xl:h-7 rounded-b-md"
          style={{
            background: 'linear-gradient(0deg, #8B5E3C 0%, #6B3F1F 40%, #5C2E18 100%)',
            borderBottom: '2.5px solid #4A2510',
            borderLeft: '2.5px solid #7A4E2D',
            borderRight: '2.5px solid #4A2510',
            boxShadow: '0 4px 10px rgba(0,0,0,0.5), inset 0 -1px 0 rgba(255,255,255,0.15)',
          }}
        >
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, transparent, transparent 8px, rgba(0,0,0,0.15) 8px, rgba(0,0,0,0.15) 9px)',
            }}
          />
          <div className="absolute top-1/2 -translate-y-1/2 left-3.5 w-3 h-3 rounded-full bg-[#C4A265] border border-[#8B6F3A] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]" />
          <div className="absolute top-1/2 -translate-y-1/2 right-3.5 w-3 h-3 rounded-full bg-[#C4A265] border border-[#8B6F3A] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]" />
        </div>
      </div>
    </div>
  );
}
