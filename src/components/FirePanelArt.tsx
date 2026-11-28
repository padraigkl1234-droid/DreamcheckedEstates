'use client';

// The cartoon fire panel at the centre of the Fire Panel page.
//
// It's built from HTML and small SVG pieces rather than one big picture, so
// the four buttons on its front are real buttons — keyboard-reachable,
// announced properly — and pressing one opens the report form for that kind
// of change.
//
// Everything on it reads off the same state as the rest of the page: the
// face on the screen follows the health band, the LEDs light for a live
// fire, a live fault and any open disablement, and the sounder on top rattles
// while a fire is live. The colours are fixed hex, not theme tokens: they
// are the illustration's own.
//
// Phones get a compact size (the max-sm: classes throughout): a narrower
// panel, smaller type, lamps and buttons, so the whole thing sits on one
// screen without anything crowding or being cut off. Desktop is unchanged.

import React from 'react';
import { Ban, Flame, Power, Wrench } from 'lucide-react';
import {
  BAND_COLOUR,
  HIT,
  healthBand,
  type FireEventType,
  type HealthBand,
} from '@/lib/firePanel';

const INK = '#1C1A17';
const BODY = '#E5533D';
const BODY_DARK = '#C9412E';
const CREAM = '#FFF6E5';

// ---- The face on the screen ------------------------------------------------

function Face({ band }: { band: HealthBand }) {
  const mouth: Record<HealthBand, React.ReactNode> = {
    healthy: <path d="M68 70 Q100 100 132 70" fill="none" stroke={INK} strokeWidth={7} strokeLinecap="round" />,
    attention: <path d="M76 80 Q100 90 124 80" fill="none" stroke={INK} strokeWidth={7} strokeLinecap="round" />,
    poor: <path d="M76 88 Q100 72 124 88" fill="none" stroke={INK} strokeWidth={7} strokeLinecap="round" />,
    critical: <ellipse cx={100} cy={82} rx={13} ry={15} fill={INK} />,
  };
  // Brows only appear once something's wrong, and climb as it gets worse.
  const brows: Partial<Record<HealthBand, React.ReactNode>> = {
    attention: (
      <>
        <path d="M58 24 L80 22" stroke={INK} strokeWidth={6} strokeLinecap="round" />
        <path d="M120 22 L142 24" stroke={INK} strokeWidth={6} strokeLinecap="round" />
      </>
    ),
    poor: (
      <>
        <path d="M58 26 L80 18" stroke={INK} strokeWidth={6} strokeLinecap="round" />
        <path d="M120 18 L142 26" stroke={INK} strokeWidth={6} strokeLinecap="round" />
      </>
    ),
    critical: (
      <>
        <path d="M56 22 L80 10" stroke={INK} strokeWidth={6} strokeLinecap="round" />
        <path d="M120 10 L144 22" stroke={INK} strokeWidth={6} strokeLinecap="round" />
      </>
    ),
  };
  const eyeRy = band === 'critical' ? 14 : 12;

  return (
    <svg viewBox="0 0 200 110" className="h-auto w-full" aria-hidden>
      {brows[band]}
      <g className="fp-blink">
        <ellipse cx={70} cy={46} rx={10} ry={eyeRy} fill={INK} />
        <ellipse cx={130} cy={46} rx={10} ry={eyeRy} fill={INK} />
        <circle cx={73} cy={41} r={3.2} fill="#fff" />
        <circle cx={133} cy={41} r={3.2} fill="#fff" />
      </g>
      {band === 'healthy' && (
        <>
          <ellipse cx={46} cy={70} rx={11} ry={7} fill="#F28C8C" opacity={0.7} />
          <ellipse cx={154} cy={70} rx={11} ry={7} fill="#F28C8C" opacity={0.7} />
        </>
      )}
      {(band === 'poor' || band === 'critical') && (
        <path d="M164 18 C158 30 156 36 164 40 C172 36 170 30 164 18 Z" fill="#6EC6F0" stroke={INK} strokeWidth={3} strokeLinejoin="round" />
      )}
      {mouth[band]}
    </svg>
  );
}

// ---- The sounder on top ----------------------------------------------------

function Sounder({ ringing }: { ringing: boolean }) {
  return (
    <svg viewBox="0 0 120 84" className="h-auto w-[112px] max-sm:w-[84px]" aria-hidden>
      {ringing && (
        <g stroke={INK} strokeWidth={4} strokeLinecap="round" fill="none" className="fp-flash-fast">
          <path d="M14 30 Q6 42 14 54" />
          <path d="M4 24 Q-6 42 4 60" />
          <path d="M106 30 Q114 42 106 54" />
          <path d="M116 24 Q126 42 116 60" />
        </g>
      )}
      <g className={ringing ? 'fp-ring' : ''}>
        <rect x={52} y={2} width={16} height={14} rx={4} fill={BODY_DARK} stroke={INK} strokeWidth={4} />
        <circle cx={60} cy={44} r={32} fill={BODY} stroke={INK} strokeWidth={4} />
        <circle cx={60} cy={44} r={20} fill={BODY_DARK} stroke={INK} strokeWidth={4} />
        <circle cx={60} cy={44} r={7} fill={CREAM} stroke={INK} strokeWidth={4} />
        <path d="M38 28 Q46 18 58 16" stroke="#fff" strokeOpacity={0.55} strokeWidth={5} strokeLinecap="round" fill="none" />
      </g>
    </svg>
  );
}

// ---- Bits of the front -----------------------------------------------------

function Led({ label, colour, on, fast }: { label: string; colour: string; on: boolean; fast?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span
        className={`block h-[26px] w-[26px] rounded-full border-[3px] max-sm:h-5 max-sm:w-5 max-sm:border-[2.5px] ${on ? (fast ? 'fp-flash-fast' : 'fp-flash') : ''}`}
        style={{
          borderColor: INK,
          // A lit lamp gets a glare spot and a glow; an unlit one is a dull
          // dark lens. They sit on a dark strip (see below), which is what
          // lets a lit red read as lit against a red panel.
          background: on ? `radial-gradient(circle at 35% 32%, #fff 0 18%, ${colour} 20%)` : '#4A3A35',
          boxShadow: on ? `0 0 0 3px ${colour}66, 0 0 18px 2px ${colour}` : 'inset 0 3px 0 rgba(0,0,0,0.35)',
        }}
      />
      <span className="text-[10px] tracking-[0.06em] font-[800] max-sm:text-[8.5px] max-sm:tracking-normal" style={{ color: on ? CREAM : '#B9A9A2' }}>
        {label}
      </span>
    </div>
  );
}

function Screw({ className }: { className: string }) {
  return (
    <span aria-hidden data-screw className={`absolute h-3.5 w-3.5 rounded-full border-[2.5px] max-sm:h-3 max-sm:w-3 max-sm:border-2 ${className}`} style={{ borderColor: INK, background: '#F1B8A8' }}>
      <span className="absolute left-1/2 top-1/2 h-[2px] w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded" style={{ background: INK }} />
    </span>
  );
}

const BUTTONS: { type: FireEventType; label: string; hint: string; colour: string; icon: typeof Flame }[] = [
  { type: 'fire', label: 'Fire', hint: `−${HIT.fire}%`, colour: '#FF5A3C', icon: Flame },
  { type: 'fault', label: 'Fault', hint: `−${HIT.fault}%`, colour: '#FFB020', icon: Wrench },
  { type: 'disablement', label: 'Disable', hint: `−${HIT.disablement}%`, colour: '#FFD84D', icon: Ban },
  { type: 'enable', label: 'Enable', hint: 'gives it back', colour: '#4CCB7A', icon: Power },
];

// ---- The panel ----------------------------------------------------------------

export function FirePanelArt({
  health,
  fireActive,
  faultActive,
  disabledCount,
  canLog,
  onPress,
}: {
  health: number;
  fireActive: boolean;
  faultActive: boolean;
  disabledCount: number;
  /** False for a viewer: the buttons show but don't do anything. */
  canLog: boolean;
  onPress: (type: FireEventType) => void;
}) {
  const band = healthBand(health);
  const tone = BAND_COLOUR[band];
  const status = fireActive ? 'FIRE!' : faultActive ? 'FAULT' : disabledCount ? `${disabledCount} DISABLED` : 'ALL NORMAL';

  return (
    <div
      className="relative mx-auto w-full max-w-[400px] select-none max-sm:max-w-[300px]"
      role="group"
      aria-label={`Fire panel. Health ${health} percent, ${status.toLowerCase()}.`}
    >
      <div className={`relative z-10 -mb-5 flex justify-center max-sm:-mb-4 ${fireActive ? '' : 'fp-float'}`}>
        <Sounder ringing={fireActive} />
      </div>

      <div
        className="relative rounded-[30px] border-[3px] px-5 pb-8 pt-6 max-sm:rounded-[24px] max-sm:px-3.5 max-sm:pb-7 max-sm:pt-5"
        style={{ borderColor: INK, background: BODY, boxShadow: `7px 7px 0 ${INK}` }}
      >
        {/* A highlight down the left edge, for a bit of shape. */}
        <span aria-hidden data-highlight className="pointer-events-none absolute bottom-6 left-2.5 top-6 w-2 rounded-full max-sm:left-1 max-sm:w-1.5" style={{ background: '#fff', opacity: 0.22 }} />
        <Screw className="left-3 top-3 max-sm:left-2 max-sm:top-2" />
        <Screw className="right-3 top-3 max-sm:right-2 max-sm:top-2" />
        <Screw className="bottom-3 left-3 max-sm:bottom-2 max-sm:left-2" />
        <Screw className="bottom-3 right-3 max-sm:bottom-2 max-sm:right-2" />

        <div className="flex justify-center">
          <span
            className="rounded-full border-[3px] px-4 py-1 text-[13px] tracking-[0.16em] font-[800] max-sm:px-3 max-sm:py-0.5 max-sm:text-[11px] max-sm:tracking-[0.12em]"
            style={{ borderColor: INK, background: CREAM, color: INK }}
          >
            FIRE ALARM
          </span>
        </div>

        {/* The screen. Its colour, and the face on it, follow the health. */}
        <div
          className="mt-4 rounded-[20px] border-[3px] px-4 pb-3 pt-4 transition-colors duration-500 max-sm:mt-3 max-sm:rounded-2xl max-sm:px-3 max-sm:pb-2 max-sm:pt-2.5"
          style={{ borderColor: INK, background: tone.screen, boxShadow: 'inset 0 4px 0 rgba(0,0,0,0.08)' }}
        >
          <div className="mx-auto max-w-[220px] max-sm:max-w-[150px]">
            <Face band={band} />
          </div>
          <div
            className="mt-1 flex flex-wrap items-center justify-between gap-x-2 rounded-lg px-2.5 py-1 font-mono text-[12px] tracking-[0.08em] font-[700] max-sm:px-2 max-sm:text-[10px] max-sm:tracking-[0.04em]"
            style={{ background: 'rgba(255,255,255,0.45)', color: tone.ink }}
          >
            <span>HEALTH {health}%</span>
            <span className={fireActive ? 'fp-flash-fast' : ''}>{status}</span>
          </div>
        </div>

        {/* The lamps sit on a dark strip, as on a real panel. */}
        <div
          className="mt-4 grid grid-cols-4 gap-2 rounded-2xl border-[3px] px-2 pb-2 pt-3 max-sm:mt-3 max-sm:gap-1 max-sm:rounded-xl max-sm:px-1 max-sm:pb-1.5 max-sm:pt-2"
          style={{ borderColor: INK, background: '#2B1D19', boxShadow: 'inset 0 3px 0 rgba(0,0,0,0.4)' }}
        >
          <Led label="FIRE" colour="#FF4D3D" on={fireActive} fast />
          <Led label="FAULT" colour="#FFB020" on={faultActive} />
          <Led label="DISABLED" colour="#FFD84D" on={disabledCount > 0} />
          <Led label="POWER" colour="#4CCB7A" on />
        </div>

        {/* The front buttons: press one to log that kind of change. */}
        <div className="mt-5 grid grid-cols-2 gap-3 max-sm:mt-3.5 max-sm:gap-2">
          {BUTTONS.map(({ type, label, hint, colour, icon: Icon }) => {
            const disabled = !canLog || (type === 'enable' && disabledCount === 0);
            return (
              <button
                key={type}
                onClick={() => onPress(type)}
                disabled={disabled}
                title={
                  !canLog
                    ? 'Viewers can see the panel but not log changes'
                    : type === 'enable' && disabledCount === 0
                      ? 'Nothing is disabled'
                      : `Log a ${label.toLowerCase()}`
                }
                className="group flex items-center gap-2.5 rounded-2xl border-[3px] px-3 py-2.5 text-left max-sm:gap-2 max-sm:rounded-xl max-sm:border-[2.5px] max-sm:px-2 max-sm:py-1.5 transition-[transform,box-shadow] duration-100 enabled:hover:-translate-y-0.5 enabled:active:translate-y-[5px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white"
                style={{ borderColor: INK, background: CREAM, boxShadow: `0 5px 0 ${INK}` }}
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[3px] max-sm:h-7 max-sm:w-7 max-sm:border-[2.5px]"
                  style={{ borderColor: INK, background: colour, color: INK }}
                >
                  <Icon className="h-4 w-4 max-sm:h-3.5 max-sm:w-3.5" strokeWidth={2.6} />
                </span>
                <span className="min-w-0 leading-tight">
                  <span className="block text-[15px] font-[800] max-sm:text-[13px]" style={{ color: INK }}>
                    {label}
                  </span>
                  <span className="block text-[11px] font-[600] max-sm:text-[10px]" style={{ color: '#6F6A61' }}>
                    {hint}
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

// ---- The health bar ---------------------------------------------------------

export function HealthBar({ health }: { health: number }) {
  const band = healthBand(health);
  const tone = BAND_COLOUR[band];
  return (
    <div className="w-full max-w-[400px] max-sm:max-w-[300px]">
      <div
        className="relative h-8 overflow-hidden rounded-full border-[3px] max-sm:h-6"
        style={{ borderColor: INK, background: '#FFFDF8', boxShadow: `4px 4px 0 ${INK}` }}
        role="meter"
        aria-label="Fire panel health"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={health}
      >
        <div
          className="h-full transition-[width,background-color] duration-700 ease-out"
          style={{
            width: `${health}%`,
            background: tone.bar,
            borderRight: health > 0 && health < 100 ? `3px solid ${INK}` : 'none',
          }}
        >
          <span aria-hidden className="block h-2 rounded-full" style={{ margin: '4px 8px 0', background: '#fff', opacity: 0.35 }} />
        </div>
        {/* Tick marks every 10%. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 flex">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="h-full flex-1 border-r-2" style={{ borderColor: 'rgba(28,26,23,0.12)' }} />
          ))}
          <span className="flex-1" />
        </div>
      </div>
    </div>
  );
}
