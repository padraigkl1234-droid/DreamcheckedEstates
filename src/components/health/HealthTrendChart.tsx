'use client';

// "Health, last 7 days" on the CCTV and Fire Panel pages: a step line, as
// health only moves in steps when something is logged or a timer runs out.
// Optionally a dashed line on from now to where health will be when a timer
// runs out, if nothing else happens.

import React from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { dayIndex, dayStart } from '@/lib/cctv';
import { hhmm } from './kit';

const INK = '#16181D';
const GRID = '#EEECE6';
const MUTED = '#5B606B';

export function trendFloor(values: number[]): number {
  return Math.max(0, Math.min(80, Math.min(...values) - 5));
}

/** A one-sentence description of the week, for screen readers. */
export function describeTrend(points: { at: number; health: number }[], projection?: { at: number; health: number } | null): string {
  if (points.length < 2) return 'No health history yet.';
  const first = points[0].health;
  const last = points[points.length - 1].health;
  const low = Math.min(...points.map((p) => p.health));
  const move = last === first ? `held at ${last}%` : `went from ${first}% to ${last}%`;
  const ahead = projection ? ` If nothing else happens it returns to ${projection.health}% at ${hhmm(projection.at)}.` : '';
  return `Over the last 7 days health ${move}${low < Math.min(first, last) ? `, at its lowest ${low}%` : ''}.${ahead}`;
}

export function HealthTrendChart({
  points,
  projection,
}: {
  points: { at: number; health: number }[];
  /** Where health goes when a timer runs out, if nothing else happens. */
  projection?: { at: number; health: number } | null;
}) {
  if (points.length < 2) return null;
  const values = points.map((p) => p.health).concat(projection ? [projection.health] : []);
  const floor = trendFloor(values);
  const step = 100 - floor <= 30 ? 10 : 100 - floor <= 60 ? 20 : 25;
  const yTicks: number[] = [];
  for (let v = 100; v >= floor; v -= step) yTicks.push(v);

  const start = points[0].at;
  const now = points[points.length - 1].at;
  // A little room after the projected step, so it reads as a step.
  const end = projection ? projection.at + Math.max(6 * 3600_000, (projection.at - now) * 0.25) : now;
  const xTicks: number[] = [];
  for (let d = dayIndex(start) + 1; dayStart(d) <= end; d++) xTicks.push(dayStart(d));

  const data: { at: number; health?: number; proj?: number }[] = points.map((p) => ({ at: p.at, health: p.health }));
  if (projection) {
    data[data.length - 1] = { ...data[data.length - 1], proj: points[points.length - 1].health };
    data.push({ at: projection.at, proj: projection.health }, { at: end, proj: projection.health });
  }

  return (
    <>
      <div role="img" aria-label={describeTrend(points, projection)} className="h-[140px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis
              dataKey="at"
              type="number"
              scale="time"
              domain={[start, end]}
              ticks={xTicks}
              interval={0}
              tickFormatter={(v: number) => new Date(v).toLocaleDateString('en-GB', { weekday: 'short' })}
              tick={{ fontSize: 11, fill: MUTED, fontFamily: 'Inter, system-ui, sans-serif' }}
              tickLine={false}
              axisLine={false}
              height={18}
            />
            <YAxis
              domain={[floor, 100]}
              ticks={yTicks}
              allowDataOverflow
              interval={0}
              tick={{ fontSize: 11, fill: MUTED, fontFamily: 'var(--font-jetbrains), monospace' }}
              tickLine={false}
              axisLine={false}
              width={28}
            />
            <Area type="stepAfter" dataKey="health" stroke={INK} strokeWidth={2} fill={INK} fillOpacity={0.06} isAnimationActive={false} dot={false} activeDot={false} />
            {projection && (
              <Line type="stepAfter" dataKey="proj" stroke={INK} strokeWidth={2} strokeDasharray="4 3" isAnimationActive={false} dot={false} activeDot={false} connectNulls />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {projection && (
        <p className="m-0 text-[12px] text-cv-muted">
          Dashed: back to <span className="font-mono text-cv-text">{projection.health}%</span> at <span className="font-mono">{hhmm(projection.at)}</span> if nothing else happens.
        </p>
      )}
    </>
  );
}
