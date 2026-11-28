// The Fire Panel's health rules (src/lib/firePanel.ts), checked against the
// cases that matter: the 24-hour recovery, the clock restarting, disablements
// only coming back when enabled, and the floor at 0.

import { describe, expect, it } from 'vitest';
import {
  HIT,
  buildLog,
  canDeleteEvent,
  formatRemaining,
  healthBand,
  panelStateAt,
  type FireEventType,
  type FirePanelEvent,
} from '@/lib/firePanel';

const H = 3_600_000;
let seq = 0;
function ev(type: FireEventType, atHours: number, extra: Partial<FirePanelEvent> = {}): FirePanelEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    teamId: 't',
    type,
    at: atHours * H,
    points: type === 'enable' ? 0 : HIT[type],
    createdAt: atHours * H + seq,
    createdBy: 'u',
    createdByName: 'U',
    ...extra,
  };
}
const health = (events: FirePanelEvent[], atHours: number) => panelStateAt(events, atHours * H).health;

describe('fires and faults', () => {
  it('start at 100 and take their points', () => {
    expect(health([], 0)).toBe(100);
    expect(health([ev('fire', 0)], 0)).toBe(70);
    expect(health([ev('fault', 0)], 0)).toBe(90);
  });

  it('come back after exactly 24 hours clear', () => {
    const events = [ev('fire', 0)];
    expect(health(events, 23.99)).toBe(70);
    expect(health(events, 24)).toBe(100);
    expect(panelStateAt(events, H).clearAt).toBe(24 * H);
  });

  it('a new fire or fault inside the 24 hours restarts the clock for all of them', () => {
    const events = [ev('fire', 0), ev('fault', 20)];
    expect(health(events, 30)).toBe(60);
    expect(panelStateAt(events, 30 * H).clearAt).toBe(44 * H);
    expect(health(events, 44)).toBe(100);
  });

  it('one that arrives after the window does not revive an earlier one', () => {
    expect(health([ev('fire', 0), ev('fault', 30)], 31)).toBe(90);
  });
});

describe('disablements and enables', () => {
  it('a disablement never recovers on its own', () => {
    expect(health([ev('disablement', 0, { zone: 'Z4' })], 1000)).toBe(85);
  });

  it('enabling gives back exactly what that disablement took', () => {
    const d = ev('disablement', 0, { zone: 'Z4' });
    const e = ev('enable', 5, { enables: d.id });
    expect(health([d, e], 4)).toBe(85);
    expect(health([d, e], 5)).toBe(100);
  });

  it('a second enable of the same zone, or one for a missing zone, does nothing', () => {
    const d = ev('disablement', 0, { zone: 'Z4' });
    const events = [d, ev('enable', 1, { enables: d.id }), ev('enable', 2, { enables: d.id }), ev('enable', 3, { enables: 'gone' })];
    expect(health(events, 4)).toBe(100);
  });

  it('survives a fire clearing around it', () => {
    const events = [ev('disablement', 0, { zone: 'Z' }), ev('fire', 1)];
    expect(health(events, 2)).toBe(55);
    expect(health(events, 25)).toBe(85);
  });
});

describe('limits', () => {
  it('floors at 0', () => {
    expect(health([ev('fire', 0), ev('fire', 1), ev('fire', 2), ev('fire', 3)], 4)).toBe(0);
  });

  it('ignores anything dated after now', () => {
    expect(health([ev('fire', 50)], 10)).toBe(100);
  });
});

describe('the log', () => {
  it('shows before and after for each report, and a line when a run clears', () => {
    const log = buildLog([ev('fire', 0), ev('fault', 2)], 30 * H);
    expect(log.map((l) => [l.kind, l.before, l.after])).toEqual([
      ['cleared', 60, 100],
      ['event', 70, 60],
      ['event', 100, 70],
    ]);
  });

  it('has no clear line until the 24 hours are up', () => {
    expect(buildLog([ev('fire', 0)], 5 * H).every((l) => l.kind === 'event')).toBe(true);
  });
});

describe('helpers', () => {
  it('bands at 80, 50 and 25', () => {
    expect([100, 80, 79, 50, 49, 25, 24].map(healthBand)).toEqual([
      'healthy', 'healthy', 'attention', 'attention', 'poor', 'poor', 'critical',
    ]);
  });

  it('formats the countdown', () => {
    expect(formatRemaining(13 * H + 20 * 60_000)).toBe('13h 20m');
    expect(formatRemaining(45 * 60_000)).toBe('45m');
    expect(formatRemaining(2 * H)).toBe('2h');
  });

  it('lets the filer take a report back for 15 minutes, a commander any time', () => {
    const mine = ev('fire', 0, { createdBy: 'me', createdAt: 0 });
    expect(canDeleteEvent(mine, 'me', false, 10 * 60_000)).toBe(true);
    expect(canDeleteEvent(mine, 'me', false, 16 * 60_000)).toBe(false);
    expect(canDeleteEvent(mine, 'other', false, 60_000)).toBe(false);
    expect(canDeleteEvent(mine, 'other', true, 1e12)).toBe(true);
  });
});
