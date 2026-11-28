'use client';

// Pieces shared by the "health" pages — the Fire Panel and CCTV. Each keeps
// its own rules for what moves health; these are the parts that look and
// behave the same on both, kept in one place so the two can't drift apart.

import React from 'react';
import { BAND_COLOUR, healthBand } from '@/lib/firePanel';
import { editSummary, type EditRecord } from '@/lib/healthEdits';

export const healthInputClass =
  'w-full rounded-[10px] border border-line bg-card px-3.5 py-2.5 text-[15px] text-ink outline-none transition-colors placeholder:text-ink-placeholder focus:border-ink';

/** 'YYYY-MM-DDTHH:mm' in local time, for a datetime-local input. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function stamp(ms: number): string {
  return new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** "85% → 80%" with a coloured badge for the change. */
export function Delta({ before, after }: { before: number; after: number }) {
  const d = after - before;
  return (
    <span className="shrink-0 text-right text-[13px] tabular-nums text-ink-dim">
      {before}% → <span className="font-semibold text-ink">{after}%</span>
      {d !== 0 && (
        <span className={`ml-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${d < 0 ? 'bg-danger-tint text-danger-deep' : 'bg-ok-tint text-ok-darker'}`}>
          {d > 0 ? '+' : ''}
          {d}
        </span>
      )}
    </span>
  );
}

/** Health over a period as a small step chart. */
export function Sparkline({ points }: { points: { at: number; health: number }[] }) {
  if (points.length < 2) return null;
  const w = 300;
  const h = 56;
  const x0 = points[0].at;
  const span = points[points.length - 1].at - x0 || 1;
  const x = (t: number) => ((t - x0) / span) * w;
  const y = (v: number) => h - 4 - (v / 100) * (h - 8);
  let d = `M0 ${y(points[0].health)}`;
  for (let i = 1; i < points.length; i++) d += ` H${x(points[i].at).toFixed(1)} V${y(points[i].health).toFixed(1)}`;
  const area = `${d} V${h} H0 Z`;
  const tone = BAND_COLOUR[healthBand(points[points.length - 1].health)];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-14 w-full" aria-hidden>
      <path d={area} fill={tone.bar} opacity={0.15} />
      <path d={d} fill="none" stroke={tone.bar} strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** Under a log row: who last edited it, with the full history behind a toggle. */
export function EditHistory({ edits }: { edits?: EditRecord[] }) {
  const [open, setOpen] = React.useState(false);
  if (!edits?.length) return null;
  return (
    <div className="mt-1">
      <button onClick={() => setOpen((o) => !o)} className="text-left text-[12px] text-ink-dim underline decoration-dotted underline-offset-2 hover:text-ink" aria-expanded={open}>
        {editSummary(edits, stamp)}
      </button>
      {open && (
        <ol className="mt-1.5 space-y-1.5 border-l-2 border-line pl-3">
          {[...edits].reverse().map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-[12px] text-ink-muted">
              <span className="font-medium text-ink">{e.byName}</span> · {stamp(e.at)}
              <ul className="mt-0.5">
                {e.changes.map((c, j) => (
                  <li key={j} className="break-words">
                    {c}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
