'use client';

// The cartoon CCTV camera at the centre of the CCTV page, on its wall bracket,
// above a little control desk.
//
// Same approach as the fire panel: HTML for the desk so its four buttons are
// real buttons, small SVG for the character. The camera's eye is its lens:
// the iris takes the health band's colour, the lid comes down and the mouth
// turns as health drops, and at critical the lens cracks and it stops panning.
// The desk's lamps show a camera down, a camera issue and whether today's
// check is done.
//
// Phones get a compact size (the max-sm: classes throughout), matching the
// Fire Panel's. Desktop is unchanged.

import React from 'react';
import { ClipboardCheck, RotateCcw, VideoOff, Wrench } from 'lucide-react';
import { BAND_COLOUR, healthBand, type HealthBand } from '@/lib/firePanel';
import { CCTV_HIT, type CctvEventType } from '@/lib/cctv';

const INK = '#1C1A17';
const CREAM = '#FFF6E5';
const BODY = '#F6F1E4';
const DESK = '#3E4F6B';

// ---- The camera ----------------------------------------------------------------

function Camera({ band, recording }: { band: HealthBand; recording: boolean }) {
  const iris = band === 'critical' ? '#8B8F98' : BAND_COLOUR[band].bar;
  const moving = band !== 'critical';

  // The lid over the top of the lens: none when healthy, lower and more
  // slanted as things get worse.
  const lid: Record<HealthBand, string | null> = {
    healthy: null,
    // The lens spans y 60–120; these come down over its top third or so.
    attention: 'M196 50 H270 V80 H196 Z',
    poor: 'M196 50 H270 V84 L196 96 Z',
    critical: 'M196 50 H270 V78 L196 88 Z',
  };
  const mouth: Record<HealthBand, React.ReactNode> = {
    healthy: <path d="M134 104 Q150 120 166 104" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />,
    attention: <path d="M138 110 Q150 115 162 110" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />,
    poor: <path d="M138 116 Q150 104 162 116" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />,
    critical: <path d="M132 112 q6 -7 12 0 t12 0 t12 0" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />,
  };

  return (
    <svg viewBox="0 28 300 130" className="h-auto w-full max-w-[330px] max-sm:max-w-[240px]" aria-hidden>
      <defs>
        <clipPath id="cctv-lens">
          <circle cx={232} cy={90} r={30} />
        </clipPath>
      </defs>

      {/* Cable from the back of the camera down into the wall */}
      <path d="M100 124 C 78 150, 58 152, 34 132" fill="none" stroke={INK} strokeWidth={4} strokeLinecap="round" />

      {/* Wall plate and bracket */}
      <rect x={8} y={42} width={34} height={96} rx={10} fill="#D9D3C4" stroke={INK} strokeWidth={4} />
      <circle cx={25} cy={58} r={4} fill="#B9B2A2" stroke={INK} strokeWidth={2.5} />
      <circle cx={25} cy={122} r={4} fill="#B9B2A2" stroke={INK} strokeWidth={2.5} />
      <rect x={38} y={81} width={50} height={18} rx={9} fill="#B9B2A2" stroke={INK} strokeWidth={4} />

      <g className={moving ? 'cctv-pan' : ''}>
        {/* Body */}
        <rect x={96} y={50} width={170} height={82} rx={24} fill={BODY} stroke={INK} strokeWidth={4} />
        <rect x={104} y={116} width={92} height={8} rx={4} fill="#E4DCC9" />
        {/* Sun hood */}
        <rect x={86} y={34} width={202} height={26} rx={13} fill="#6E7787" stroke={INK} strokeWidth={4} />
        <path d="M102 42 H200" stroke="#fff" strokeOpacity={0.35} strokeWidth={4} strokeLinecap="round" />

        {/* Recording lamp */}
        <circle
          cx={120}
          cy={76}
          r={6.5}
          fill={recording ? '#FF3B30' : '#6B4A44'}
          stroke={INK}
          strokeWidth={3}
          className={recording ? 'fp-flash' : ''}
        />

        {band === 'healthy' && <ellipse cx={186} cy={110} rx={10} ry={6} fill="#F28C8C" opacity={0.6} />}
        {mouth[band]}

        {/* The lens: the camera's eye */}
        <circle cx={232} cy={90} r={38} fill="#2F3542" stroke={INK} strokeWidth={4} />
        <circle cx={232} cy={90} r={30} fill="#1B1F27" />
        <g clipPath="url(#cctv-lens)">
          <g className={moving ? 'cctv-look' : ''}>
            <circle cx={232} cy={92} r={19} fill={iris} className="transition-[fill] duration-500" />
            <circle cx={232} cy={92} r={8.5} fill={INK} />
            <circle cx={238} cy={85} r={4.5} fill="#fff" opacity={0.9} />
          </g>
          {band === 'critical' && (
            <path d="M210 70 L228 88 L222 96 L244 116 M232 88 L254 78" fill="none" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
          )}
          {lid[band] && <path d={lid[band] as string} fill={BODY} stroke={INK} strokeWidth={4} strokeLinejoin="round" />}
        </g>
        <circle cx={232} cy={90} r={30} fill="none" stroke={INK} strokeWidth={3} />

        {(band === 'poor' || band === 'critical') && (
          <path d="M196 64 C190 76 188 82 196 86 C204 82 202 76 196 64 Z" fill="#6EC6F0" stroke={INK} strokeWidth={3} strokeLinejoin="round" />
        )}
      </g>
    </svg>
  );
}

// ---- The desk --------------------------------------------------------------

function Lamp({ label, colour, on, flash }: { label: string; colour: string; on: boolean; flash?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span
        className={`block h-[24px] w-[24px] rounded-full border-[3px] max-sm:h-5 max-sm:w-5 max-sm:border-[2.5px] ${on && flash ? 'fp-flash' : ''}`}
        style={{
          borderColor: INK,
          background: on ? `radial-gradient(circle at 35% 32%, #fff 0 18%, ${colour} 20%)` : '#3F4654',
          boxShadow: on ? `0 0 0 3px ${colour}66, 0 0 16px 2px ${colour}` : 'inset 0 3px 0 rgba(0,0,0,0.35)',
        }}
      />
      <span className="text-[10px] tracking-[0.06em] font-[800] max-sm:text-[8.5px] max-sm:tracking-normal" style={{ color: on ? CREAM : '#9AA4B5' }}>
        {label}
      </span>
    </div>
  );
}

const BUTTONS: { type: CctvEventType; label: string; hint: string; colour: string; icon: typeof VideoOff }[] = [
  { type: 'down', label: 'Camera down', hint: `−${CCTV_HIT.down}%`, colour: '#FF5A3C', icon: VideoOff },
  { type: 'issue', label: 'Camera issue', hint: `−${CCTV_HIT.issue}%`, colour: '#FFB020', icon: Wrench },
  { type: 'restored', label: 'Restored', hint: 'gives it back', colour: '#4CCB7A', icon: RotateCcw },
  { type: 'check', label: 'Daily check', hint: 'done today?', colour: '#7FB2FF', icon: ClipboardCheck },
];

export function CctvArt({
  health,
  downCount,
  issueCount,
  checkedToday,
  missedDays,
  canLog,
  onPress,
}: {
  health: number;
  downCount: number;
  issueCount: number;
  checkedToday: boolean;
  missedDays: number;
  canLog: boolean;
  onPress: (type: CctvEventType) => void;
}) {
  const band = healthBand(health);
  const tone = BAND_COLOUR[band];
  const openCount = downCount + issueCount;
  const status =
    downCount > 0
      ? `${downCount} DOWN`
      : issueCount > 0
        ? `${issueCount} ISSUE${issueCount === 1 ? '' : 'S'}`
        : 'ALL CAMERAS OK';
  const checkLine = checkedToday ? 'CHECK: DONE TODAY' : missedDays > 0 ? `CHECK: ${missedDays} DAY${missedDays === 1 ? '' : 'S'} MISSED` : 'CHECK: DUE TODAY';

  return (
    <div
      className="relative mx-auto flex w-full max-w-[400px] select-none flex-col items-center max-sm:max-w-[300px]"
      role="group"
      aria-label={`CCTV. Health ${health} percent, ${status.toLowerCase()}, ${checkLine.toLowerCase()}.`}
    >
      <Camera band={band} recording={health > 0} />

      <div
        className="relative mt-1 w-full rounded-[28px] border-[3px] px-5 pb-6 pt-5 max-sm:rounded-[22px] max-sm:px-3.5 max-sm:pb-4 max-sm:pt-4"
        style={{ borderColor: INK, background: DESK, boxShadow: `7px 7px 0 ${INK}` }}
      >
        <span aria-hidden data-highlight className="pointer-events-none absolute bottom-6 left-2.5 top-6 w-2 rounded-full max-sm:left-1 max-sm:w-1.5" style={{ background: '#fff', opacity: 0.12 }} />

        <div className="flex justify-center">
          <span className="rounded-full border-[3px] px-4 py-1 text-[13px] tracking-[0.16em] font-[800] max-sm:px-3 max-sm:py-0.5 max-sm:text-[11px] max-sm:tracking-[0.12em]" style={{ borderColor: INK, background: CREAM, color: INK }}>
            CCTV CONTROL
          </span>
        </div>

        {/* The monitor: health and what's wrong, in LCD type. */}
        <div
          className="mt-4 rounded-[18px] border-[3px] px-4 py-3 font-mono transition-colors duration-500 max-sm:mt-3 max-sm:rounded-2xl max-sm:px-3 max-sm:py-2"
          style={{ borderColor: INK, background: tone.screen, color: tone.ink, boxShadow: 'inset 0 4px 0 rgba(0,0,0,0.08)' }}
        >
          <div className="flex items-baseline justify-between">
            <span className="text-[12px] tracking-[0.08em] font-[700] max-sm:text-[10px]">HEALTH</span>
            <span className="text-[26px] leading-none tracking-tight font-[800] max-sm:text-[20px]">{health}%</span>
          </div>
          {/* Never truncated: if both halves don't fit, the second wraps
              onto its own line rather than losing its last letters. */}
          <div
            className="mt-2 flex flex-wrap items-center justify-between gap-x-2 rounded-lg px-2.5 py-1 text-[11.5px] tracking-[0.06em] font-[700] max-sm:mt-1.5 max-sm:px-2 max-sm:text-[10px] max-sm:tracking-[0.02em]"
            style={{ background: 'rgba(255,255,255,0.45)' }}
          >
            <span className={downCount > 0 ? 'fp-flash' : ''}>{status}</span>
            <span>{checkLine}</span>
          </div>
        </div>

        <div
          className="mt-4 grid grid-cols-4 gap-2 rounded-2xl border-[3px] px-2 pb-2 pt-3 max-sm:mt-3 max-sm:gap-1 max-sm:rounded-xl max-sm:px-1 max-sm:pb-1.5 max-sm:pt-2"
          style={{ borderColor: INK, background: '#1F2633', boxShadow: 'inset 0 3px 0 rgba(0,0,0,0.4)' }}
        >
          <Lamp label="REC" colour="#FF3B30" on={health > 0} flash />
          <Lamp label="DOWN" colour="#FF5A3C" on={downCount > 0} flash />
          <Lamp label="ISSUE" colour="#FFB020" on={issueCount > 0} />
          <Lamp label="CHECKED" colour="#4CCB7A" on={checkedToday} />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 max-sm:mt-3.5 max-sm:gap-2">
          {BUTTONS.map(({ type, label, hint, colour, icon: Icon }) => {
            const disabled = !canLog || (type === 'restored' && openCount === 0);
            const shownHint = type === 'check' && checkedToday ? 'done today ✓' : hint;
            return (
              <button
                key={type}
                onClick={() => onPress(type)}
                disabled={disabled}
                title={
                  !canLog
                    ? 'Viewers can see CCTV health but not log changes'
                    : type === 'restored' && openCount === 0
                      ? 'No cameras are down or have issues'
                      : `Log ${label.toLowerCase()}`
                }
                className="flex items-center gap-2.5 rounded-2xl border-[3px] px-3 py-2.5 text-left max-sm:gap-2 max-sm:rounded-xl max-sm:border-[2.5px] max-sm:px-2 max-sm:py-1.5 transition-[transform,box-shadow] duration-100 enabled:hover:-translate-y-0.5 enabled:active:translate-y-[5px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white"
                style={{ borderColor: INK, background: CREAM, boxShadow: `0 5px 0 ${INK}` }}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[3px] max-sm:h-7 max-sm:w-7 max-sm:border-[2.5px]" style={{ borderColor: INK, background: colour, color: INK }}>
                  <Icon className="h-4 w-4 max-sm:h-3.5 max-sm:w-3.5" strokeWidth={2.6} />
                </span>
                <span className="min-w-0 leading-tight">
                  <span className="block text-[14px] font-[800] max-sm:text-[12.5px]" style={{ color: INK }}>
                    {label}
                  </span>
                  <span className="block text-[11px] font-[600] max-sm:text-[10px]" style={{ color: '#6F6A61' }}>
                    {shownHint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
