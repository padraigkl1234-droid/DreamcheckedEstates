// CCTV health rules (src/lib/cctv.ts): cameras down and with issues stay until
// restored, and each day that ends without a daily check costs health until
// the next check is logged.

import { describe, expect, it } from 'vitest';
import {
  CCTV_HIT,
  buildCctvLog,
  cctvLogRows,
  cctvStateAt,
  dayIndex,
  dayStart,
  filterCctvLog,
  knownCameras,
  type CctvEvent,
  type CctvEventType,
} from '@/lib/cctv';

/** Local time on a given day of November 2026. */
const t = (day: number, hour = 9, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();

let seq = 0;
function ev(type: CctvEventType, at: number, extra: Partial<CctvEvent> = {}): CctvEvent {
  seq += 1;
  return { id: `c${seq}`, teamId: 't', type, at, points: 0, createdAt: at + seq, createdBy: 'u', createdByName: 'U', ...extra };
}
const health = (events: CctvEvent[], at: number) => cctvStateAt(events, at).health;

describe('cameras down and with issues', () => {
  it('uses the agreed amounts', () => {
    expect(CCTV_HIT).toEqual({ down: 5, issue: 3, missedCheck: 5 });
  });

  it('take their points and keep them until restored', () => {
    const down = ev('down', t(2), { camera: 'Cam 4' });
    const issue = ev('issue', t(2, 10), { camera: 'Cam 7' });
    const events = [ev('check', t(2, 8)), down, issue];
    expect(health(events, t(2, 11))).toBe(92);
    // Still there late the same day; no daily-check effect yet as today was checked.
    expect(health(events, t(2, 23, 59))).toBe(92);
  });

  it('restoring a camera clears everything open on it, and only it', () => {
    const d = ev('down', t(2, 9), { camera: 'Cam 4' });
    const i = ev('issue', t(2, 9, 30), { camera: 'cam 4 ' });
    const other = ev('issue', t(2, 10), { camera: 'Cam 7' });
    const r = ev('restored', t(2, 12), { camera: 'Cam 4', restores: [d.id, i.id] });
    const events = [ev('check', t(2, 8)), d, i, other, r];
    // Cam 4 counts once at its worst (5), Cam 7 is degraded (3).
    expect(health(events, t(2, 11))).toBe(92);
    expect(health(events, t(2, 12))).toBe(97);
    const s = cctvStateAt(events, t(2, 13));
    expect(s.cameras.map((c) => c.camera)).toEqual(['Cam 7']);
  });

  it('groups by camera regardless of spacing and case, longest open first', () => {
    const events = [
      ev('check', t(2, 8)),
      ev('issue', t(2, 9), { camera: 'Gate' }),
      ev('issue', t(2, 9, 5), { camera: 'Cam 4', note: 'Flickering', priority: 'high', faultTypes: ['intermittent'] }),
      ev('down', t(2, 9, 10), { camera: ' cam 4', faultTypes: ['nopic'] }),
    ];
    const s = cctvStateAt(events, t(2, 10));
    expect(s.cameras.map((c) => [c.camera, c.items.length, c.points, c.status])).toEqual([
      ['Gate', 1, 3, 'issue'],
      ['Cam 4', 2, 5, 'down'],
    ]);
    const cam4 = s.cameras[1];
    expect([cam4.since, cam4.latestNote, cam4.priority, cam4.faultTypes]).toEqual([t(2, 9, 5), 'Flickering', 'high', ['nopic', 'intermittent']]);
    // One camera offline, one degraded.
    expect([s.downCount, s.issueCount]).toEqual([1, 1]);
  });

  it('counts one camera once, at its worst status', () => {
    const base = [ev('check', t(2, 8)), ev('issue', t(2, 9), { camera: 'Cam 4' })];
    expect(health(base, t(2, 10))).toBe(97);
    // A second degraded report on it changes nothing; going offline costs 2 more.
    expect(health([...base, ev('issue', t(2, 9, 30), { camera: 'cam 4' })], t(2, 10))).toBe(97);
    expect(health([...base, ev('down', t(2, 9, 30), { camera: 'Cam 4' })], t(2, 10))).toBe(95);
  });

  it('flags a fault that came back after a repair', () => {
    const d1 = ev('down', t(2, 9), { camera: 'Cam 4' });
    const events = [ev('check', t(2, 8)), d1, ev('restored', t(2, 11), { camera: 'Cam 4', restores: [d1.id] }), ev('issue', t(2, 15), { camera: 'Cam 4' }), ev('issue', t(2, 16), { camera: 'Gate' })];
    const s = cctvStateAt(events, t(2, 17));
    expect(s.cameras.map((c) => [c.camera, c.repeat])).toEqual([
      ['Cam 4', true],
      ['Gate', false],
    ]);
    const noted = cctvStateAt([ev('down', t(2, 9), { camera: 'Lift', note: 'Was repaired last week, gone again' })], t(2, 10));
    expect(noted.cameras[0].repeat).toBe(true);
  });

  it('a restore naming nothing open changes nothing', () => {
    const d = ev('down', t(2, 9), { camera: 'Cam 4' });
    const events = [ev('check', t(2, 8)), d, ev('restored', t(2, 10), { camera: 'Cam 9', restores: ['nope'] })];
    expect(health(events, t(2, 11))).toBe(95);
  });
});

describe('the daily check', () => {
  it('nothing is due before anything has been logged', () => {
    expect(health([], t(20))).toBe(100);
    expect(cctvStateAt([], t(20)).started).toBe(false);
  });

  it('today never counts against you while it is still today', () => {
    const events = [ev('down', t(2, 9), { camera: 'Cam 1' })];
    expect(health(events, t(2, 23, 59))).toBe(95);
    expect(cctvStateAt(events, t(2, 23, 59)).missedDays).toBe(0);
  });

  it('a day that ends without a check costs 5 from midnight', () => {
    const events = [ev('check', t(2, 8))];
    expect(health(events, t(3, 23, 59))).toBe(100); // the 3rd is still today
    expect(health(events, dayStart(dayIndex(t(4))))).toBe(95); // midnight into the 4th
  });

  it('missed days add up', () => {
    const events = [ev('check', t(2, 8))];
    expect(cctvStateAt(events, t(6, 12)).missedDays).toBe(3); // 3rd, 4th, 5th
    expect(health(events, t(6, 12))).toBe(85);
    expect(cctvStateAt(events, t(6, 12)).missedFrom).toBe(dayIndex(t(3)));
  });

  it('logging a check gives all of it back', () => {
    const events = [ev('check', t(2, 8)), ev('check', t(6, 10))];
    expect(health(events, t(6, 9, 59))).toBe(85);
    expect(health(events, t(6, 10))).toBe(100);
    expect(cctvStateAt(events, t(6, 11)).checkedToday?.at).toBe(t(6, 10));
  });

  it('tracking starts the day of the first report, so that day can be missed too', () => {
    const events = [ev('issue', t(2, 15), { camera: 'Cam 3' })];
    expect(health(events, t(3, 9))).toBe(92); // issue 3 + the 2nd missed 5
  });

  it('a check logged late for yesterday counts for yesterday', () => {
    const events = [ev('check', t(2, 8)), ev('check', t(3, 20), { createdAt: t(4, 9) })];
    expect(health(events, t(4, 10))).toBe(100);
  });

  it('counts days correctly across the clocks changing', () => {
    // UK clocks go back on 25 Oct 2026, making that day 25 hours long.
    const oct = (day: number, hour = 9) => new Date(2026, 9, day, hour).getTime();
    const events = [ev('check', oct(24, 8))];
    expect(cctvStateAt(events, oct(27, 12)).missedDays).toBe(2); // the 25th and 26th
    expect(health(events, oct(26, 23))).toBe(95); // only the 25th has ended
  });

  it('floors at 0', () => {
    expect(health([ev('check', t(1, 8))], t(30, 9))).toBe(0); // 28 days missed
  });
});

describe('the log', () => {
  const d = ev('down', t(2, 9), { camera: 'Cam 4', note: 'No picture' });
  const events = [ev('check', t(2, 8)), d, ev('restored', t(4, 12), { camera: 'Cam 4', restores: [d.id] })];
  const now = t(5, 12);
  const log = buildCctvLog(events, now);

  it('has a line for each missed day, at the midnight it was missed', () => {
    const missed = log.filter((l) => l.kind === 'missed');
    // The 3rd and 4th ended without a check; the 5th is today.
    expect(missed.map((l) => l.at)).toEqual([dayStart(dayIndex(t(5))), dayStart(dayIndex(t(4)))]);
  });

  it('shows before and after on every line', () => {
    expect(log.map((l) => [l.kind === 'event' ? l.event.type : 'missed', l.before, l.after])).toEqual([
      ['missed', 95, 90],     // midnight into the 5th: the 4th missed
      ['restored', 90, 95],   // Cam 4 back on the 4th
      ['missed', 95, 90],     // midnight into the 4th: the 3rd missed
      ['down', 100, 95],
      ['check', 100, 100],
    ]);
  });

  it('filters and exports, with missed lines counted as daily checks', () => {
    expect(filterCctvLog(log, 'all', 'check', now).map((l) => l.kind)).toEqual(['missed', 'missed', 'event']);
    // Midnight's missed line, and the restore exactly 24h ago (the edge counts as inside).
    expect(filterCctvLog(log, '24h', 'all', now)).toHaveLength(2);
    const rows = cctvLogRows(log);
    expect(rows[0].kind).toBe('Check missed');
    expect(rows[0].by).toBe('Automatic');
    expect(rows.find((r) => r.kind === 'Offline')?.zone).toBe('Cam 4');
    expect(rows.find((r) => r.kind === 'Daily check')?.zone).toBe('All cameras');
  });

  it('puts the structured details in the export notes', () => {
    const rows = cctvLogRows(
      buildCctvLog(
        [ev('issue', t(2, 9), { camera: 'Gate', note: 'Cutting out', faultTypes: ['intermittent', 'norec'], priority: 'urgent', contractorNotified: true, contractorName: 'Acme', jobReference: 'J-12', photos: [{ url: 'u', path: 'p' }] })],
        t(2, 10)
      )
    );
    expect(rows[0].notes).toBe('Intermittent, Not recording · Urgent priority · Contractor notified (Acme), job J-12 · 1 photo · Cutting out');
  });

  it('suggests cameras already used, newest first, without duplicates', () => {
    expect(knownCameras([ev('down', t(1), { camera: 'Cam 4' }), ev('issue', t(3), { camera: 'cam 4' }), ev('issue', t(2), { camera: 'Gate' })])).toEqual([
      'cam 4',
      'Gate',
    ]);
  });
});
