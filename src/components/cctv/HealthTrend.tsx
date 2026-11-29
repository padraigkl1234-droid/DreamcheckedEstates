'use client';

// "Health, last 7 days" on the CCTV page: a step line, as health only ever
// moves in steps when something is logged or a day goes unchecked.

import React from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { dayIndex, dayStart } from '@/lib/cctv';

const INK = '#16181D';
const GRID = '#EEECE6';
const MUTED = '#5B606B';

export function trendFloor(points: { health: number }[]): number {
  const low = Math.min(...points.map((p) => p.health));
  return Math.max(0, Math.min(80, low - 5));
}

/** A one-sentence description of the week, for screen readers. */
export function describeTrend(points: { at: number; health: number }[]): string {
  if (points.length < 2) return 'No health history yet.';
  const first = points[0].health;
  const last = points[points.length - 1].health;
  const low = Math.min(...points.map((p) => p.health));
  const move = last === first ? `held at ${last}%` : `went from ${first}% to ${last}%`;
  return `Over the last 7 days health ${move}${low < Math.min(first, last) ? `, at its lowest ${low}%` : ''}.`;
}

export function HealthTrend({ points }: { points: { at: number; health: number }[] }) {
  if (points.length < 2) return null;
  const floor = trendFloor(points);
  const step = 100 - floor <= 30 ? 10 : 100 - floor <= 60 ? 20 : 25;
  const yTicks: number[] = [];
  for (let v = 100; v >= floor; v -= step) yTicks.push(v);

  const start = points[0].at;
  const end = points[points.length - 1].at;
  // A label at the start of each day in view.
  const xTicks: number[] = [];
  for (let d = dayIndex(start) + 1; dayStart(d) <= end; d++) xTicks.push(dayStart(d));

  return (
    <div role="img" aria-label={describeTrend(points)} className="h-[140px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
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
          <Area
            type="stepAfter"
            dataKey="health"
            stroke={INK}
            strokeWidth={2}
            fill={INK}
            fillOpacity={0.06}
            isAnimationActive={false}
            dot={false}
            activeDot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
