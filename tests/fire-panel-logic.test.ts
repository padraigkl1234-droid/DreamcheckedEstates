// The Fire Panel's health rules (src/lib/firePanel.ts), checked against the
// cases that matter: the 24-hour recovery, the clock restarting, disablements
// only coming back when enabled, and the floor at 0.

import { describe, expect, it } from 'vitest';
import {
  HIT,
  buildLog,
  filterLog,
  logRows,
  canDeleteEvent,
  formatRemaining,
  healthBand,
  panelStateAt,
  pointsFor,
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
    points: pointsFor({ type }),
    createdAt: atHours * H + seq,
    createdBy: 'u',
    createdByName: 'U',
    ...extra,
  };
}
const health = (events: FirePanelEvent[], atHours: number) => panelStateAt(events, atHours * H).health;

// Faults logged without `untilFixed` were filed under the old 24-hour rule;
// the tests below that use plain ev('fault') check that rule still holds for them.
describe('fires and faults', () => {
  it('start at 100 and take their points', () => {
    expect(HIT).toEqual({ fire: 5, fault: 3, disablement: 5 });
    expect(health([], 0)).toBe(100);
    expect(health([ev('fire', 0)], 0)).toBe(95);
    expect(health([ev('fault', 0)], 0)).toBe(97);
  });

  it('score by the current amounts, not whatever a report was logged at', () => {
    // A report filed under the old scale (30) counts at today's 5.
    expect(health([ev('fire', 0, { points: 30 })], 0)).toBe(95);
  });

  it('come back after exactly 24 hours clear', () => {
    const events = [ev('fire', 0)];
    expect(health(events, 23.99)).toBe(95);
    expect(health(events, 24)).toBe(100);
    expect(panelStateAt(events, H).clearAt).toBe(24 * H);
  });

  it('a new fire or fault inside the 24 hours restarts the clock for all of them', () => {
    const events = [ev('fire', 0), ev('fault', 20)];
    expect(health(events, 30)).toBe(92);
    expect(panelStateAt(events, 30 * H).clearAt).toBe(44 * H);
    expect(health(events, 44)).toBe(100);
  });

  it('one that arrives after the window does not revive an earlier one', () => {
    expect(health([ev('fire', 0), ev('fault', 30)], 31)).toBe(97);
  });
});

describe('disablements and enables', () => {
  it('a disablement never recovers on its own', () => {
    expect(health([ev('disablement', 0, { zone: 'Z4' })], 1000)).toBe(95);
  });

  it('enabling gives back exactly what that disablement took', () => {
    const d = ev('disablement', 0, { zone: 'Z4' });
    const e = ev('enable', 5, { enables: d.id });
    expect(health([d, e], 4)).toBe(95);
    expect(health([d, e], 5)).toBe(100);
  });

  it('a second enable of the same zone, or one for a missing zone, does nothing', () => {
    const d = ev('disablement', 0, { zone: 'Z4' });
    const events = [d, ev('enable', 1, { enables: d.id }), ev('enable', 2, { enables: d.id }), ev('enable', 3, { enables: 'gone' })];
    expect(health(events, 4)).toBe(100);
  });

  it('survives a fire clearing around it', () => {
    const events = [ev('disablement', 0, { zone: 'Z' }), ev('fire', 1)];
    expect(health(events, 2)).toBe(90);
    expect(health(events, 25)).toBe(95);
  });
});

describe('limits', () => {
  it('floors at 0', () => {
    // 21 fires an hour apart is 105% lost, all inside one run.
    const fires = Array.from({ length: 21 }, (_, i) => ev('fire', i));
    expect(health(fires, 21)).toBe(0);
  });

  it('ignores anything dated after now', () => {
    expect(health([ev('fire', 50)], 10)).toBe(100);
  });
});

describe('the log', () => {
  it('shows before and after for each report, and a line when a run clears', () => {
    const log = buildLog([ev('fire', 0), ev('fault', 2)], 30 * H);
    expect(log.map((l) => [l.kind, l.before, l.after])).toEqual([
      ['cleared', 92, 100],
      ['event', 95, 92],
      ['event', 100, 95],
    ]);
  });

  it('has no clear line until the 24 hours are up', () => {
    expect(buildLog([ev('fire', 0)], 5 * H).every((l) => l.kind === 'event')).toBe(true);
  });
});

describe('viewing a slice of the log', () => {
  const events = [
    ev('disablement', 0, { zone: 'Z' }), // 400 days before "now"
    ev('fault', 9000),                    // ~25 days before
    ev('fire', 9500),                     // ~4 days before
    ev('fault', 9590),                    // 10h before
  ];
  const now = 9600 * H;
  const log = buildLog(events, now);
  const kinds = (range: Parameters<typeof filterLog>[1], type: Parameters<typeof filterLog>[2] = 'all') =>
    filterLog(log, range, type, now).map((l) => (l.kind === 'event' ? l.event.type : 'cleared'));

  it('narrows by period', () => {
    expect(kinds('24h')).toEqual(['fault']);
    expect(kinds('7d')).toEqual(['fault', 'cleared', 'fire']);
    expect(kinds('30d')).toEqual(['fault', 'cleared', 'fire', 'cleared', 'fault']);
    expect(kinds('12m')).toHaveLength(5);
    expect(kinds('all')).toHaveLength(6);
  });

  it('narrows by kind, keeping the clear lines with fires and faults', () => {
    expect(kinds('all', 'disablement')).toEqual(['disablement']);
    expect(kinds('7d', 'fire')).toEqual(['cleared', 'fire']);
  });

  it('turns lines into export rows', () => {
    const rows = logRows(filterLog(log, '7d', 'all', now));
    expect(rows.map((r) => r.kind)).toEqual(['Fault', '24 hours clear', 'Fire']);
    expect(rows[1].by).toBe('Automatic');
    expect(rows[1].loggedAt).toBeNull();
    expect([rows[2].before, rows[2].after]).toEqual([95, 90]);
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

describe('faults under the current rule (until fixed)', () => {
  const fault = (h: number, extra: Partial<FirePanelEvent> = {}) => ev('fault', h, { untilFixed: true, ...extra });

  it('count until marked fixed, however long that takes', () => {
    const f = fault(0);
    expect(health([f], 100)).toBe(97);
    const fixed = ev('fixed', 120, { fixes: f.id });
    expect(health([f, fixed], 119)).toBe(97);
    expect(health([f, fixed], 120)).toBe(100);
  });

  it("don't join a fire's 24-hour run, so a fire still clears on its own", () => {
    const events = [fault(0), ev('fire', 1)];
    expect(health(events, 2)).toBe(92);
    expect(health(events, 25)).toBe(97);
    expect(panelStateAt(events, 2 * H).clearAt).toBe(25 * H);
  });

  it('show as open faults with their updates; old-rule ones carry their expiry', () => {
    const f = fault(0, { zone: 'Panel' });
    const u = ev('faultUpdate', 2, { updates: f.id, note: 'Part ordered' });
    const legacy = ev('fault', 3);
    const s = panelStateAt([f, u, legacy], 4 * H);
    expect(s.openFaults.map((o) => [o.fault.id, o.updates.map((x) => x.note), o.expiresAt])).toEqual([
      [f.id, ['Part ordered'], null],
      [legacy.id, [], 27 * H],
    ]);
    expect(s.faultActive).toBe(true);
  });

  it('an old-rule fault marked fixed stops counting at once', () => {
    const legacy = ev('fault', 0);
    expect(health([legacy, ev('fixed', 2, { fixes: legacy.id })], 3)).toBe(100);
  });
});

describe('event mode and tests', () => {
  it('cost nothing, and event mode stays on until ended', () => {
    const e = ev('event', 0, { eventName: 'Gig' });
    expect(health([e, ev('test', 1, { callPointRef: 'MCP 4', testResult: 'pass' })], 2)).toBe(100);
    expect(panelStateAt([e], 50 * H).activeEvent?.id).toBe(e.id);
    expect(panelStateAt([e, ev('eventEnd', 5, { ends: e.id })], 6 * H).activeEvent).toBeNull();
  });

  it('filter with their own chips; a fix and an update go with Fault', () => {
    const f = ev('fault', 0, { untilFixed: true });
    const log = buildLog([f, ev('faultUpdate', 1, { updates: f.id }), ev('fixed', 2, { fixes: f.id }), ev('event', 3), ev('test', 4)], 5 * H);
    const types = (t: Parameters<typeof filterLog>[2]) => filterLog(log, 'all', t, 5 * H).map((l) => (l.kind === 'event' ? l.event.type : 'cleared'));
    expect(types('fault')).toEqual(['fixed', 'faultUpdate', 'fault']);
    expect(types('event')).toEqual(['event']);
    expect(types('test')).toEqual(['test']);
  });
});
