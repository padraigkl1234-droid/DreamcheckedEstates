// CCTV "health": the same idea as the Fire Panel's — one number, 0–100,
// worked out from what's been logged — with rules of its own.
//
//   * Health starts at 100%.
//   * A camera down takes 5, a camera issue 3. Each is logged against a
//     named camera and stays until that camera is logged as restored, which
//     clears everything open on it at once.
//   * Every calendar day needs a daily check. A day with none logged by
//     midnight costs 5. Missed days add up until a check is logged, and
//     logging one gives all of them back. Today never counts against you
//     while it is still today.
//   * Tracking starts on the day of the first thing ever logged, so a team
//     that hasn't started using the page isn't marked down for it.
//
// As with the Fire Panel, nothing is stored as "the health": it's
// recalculated from the log and the clock, so a missed day appears on its
// own at midnight without anyone having to press anything.

import type { LogRange, LogRow } from '@/lib/firePanel';
import { LOG_RANGES } from '@/lib/firePanel';
import type { EditRecord } from '@/lib/healthEdits';

export type CctvEventType = 'down' | 'issue' | 'restored' | 'check';

export interface CctvEvent {
  id: string;
  teamId: string;
  type: CctvEventType;
  /** When it happened (ms). A check counts for the calendar day this falls on. */
  at: number;
  /** What it took off when logged, for the record. Health uses CCTV_HIT. */
  points: number;
  /** The camera, on a down, an issue or a restore. */
  camera?: string;
  /** On a restore: the downs and issues it closes. */
  restores?: string[];
  note?: string;
  createdAt: number;
  createdBy: string;
  createdByName: string;
  /** Every change made after it was filed, oldest first. */
  edits?: EditRecord[];
}

export const CCTV_HIT = { down: 5, issue: 3, missedCheck: 5 };

export const CCTV_LABEL: Record<CctvEventType, string> = {
  down: 'Camera down',
  issue: 'Camera issue',
  restored: 'Restored',
  check: 'Daily check',
};

export function cctvPoints(e: Pick<CctvEvent, 'type'>): number {
  return e.type === 'down' ? CCTV_HIT.down : e.type === 'issue' ? CCTV_HIT.issue : 0;
}

/** Two spellings of one camera ("Cam 4 ", "cam 4") are the same camera. */
export const cameraKey = (name: string | undefined) => (name ?? '').trim().toLowerCase();

// ---- Calendar days -----------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

/** A whole-number index for the local calendar day `ms` falls on. Built from
 *  the local date rather than dividing ms, so clock changes don't shift it. */
export function dayIndex(ms: number): number {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}

/** Local midnight at the start of day `index`. */
export function dayStart(index: number): number {
  const u = new Date(index * DAY);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()).getTime();
}

// ---- State at a moment -----------------------------------------------------

export interface CameraFaults {
  camera: string;
  key: string;
  items: CctvEvent[];
  points: number;
}

export interface CctvState {
  health: number;
  /** Downs and issues not yet restored, oldest first. */
  open: CctvEvent[];
  /** The same, grouped by camera. Cameras that are down come first. */
  cameras: CameraFaults[];
  downCount: number;
  issueCount: number;
  /** Days since the last check that ended without one. */
  missedDays: number;
  /** The first of those missed days (its index), or null. */
  missedFrom: number | null;
  /** Today's check, if one has been logged. */
  checkedToday: CctvEvent | null;
  /** Whether anything has ever been logged — before that, nothing is due. */
  started: boolean;
}

const byTime = (a: CctvEvent, b: CctvEvent) => a.at - b.at || a.createdAt - b.createdAt;

export function cctvStateAt(allEvents: CctvEvent[], now: number): CctvState {
  const events = allEvents.filter((e) => e.at <= now).sort(byTime);
  const today = dayIndex(now);

  const restored = new Set(events.filter((e) => e.type === 'restored').flatMap((e) => e.restores ?? []));
  const open = events.filter((e) => (e.type === 'down' || e.type === 'issue') && !restored.has(e.id));

  const groups = new Map<string, CameraFaults>();
  for (const e of open) {
    const key = cameraKey(e.camera);
    const g = groups.get(key) ?? { camera: (e.camera ?? '').trim() || 'Unnamed camera', key, items: [], points: 0 };
    g.items.push(e);
    g.points += cctvPoints(e);
    groups.set(key, g);
  }
  const cameras = [...groups.values()].sort(
    (a, b) => Number(b.items.some((i) => i.type === 'down')) - Number(a.items.some((i) => i.type === 'down')) || a.items[0].at - b.items[0].at
  );

  // Missed checks: whole days since the last check (or since tracking began)
  // that have already ended.
  const started = events.length > 0;
  let missedDays = 0;
  let missedFrom: number | null = null;
  if (started) {
    const checks = events.filter((e) => e.type === 'check');
    const lastCheckDay = checks.length ? Math.max(...checks.map((c) => dayIndex(c.at))) : dayIndex(events[0].at) - 1;
    missedDays = Math.max(0, today - lastCheckDay - 1);
    if (missedDays > 0) missedFrom = lastCheckDay + 1;
  }
  const checkedToday = [...events].reverse().find((e) => e.type === 'check' && dayIndex(e.at) === today) ?? null;

  const lost = open.reduce((n, e) => n + cctvPoints(e), 0) + missedDays * CCTV_HIT.missedCheck;
  return {
    health: Math.max(0, Math.min(100, 100 - lost)),
    open,
    cameras,
    downCount: open.filter((e) => e.type === 'down').length,
    issueCount: open.filter((e) => e.type === 'issue').length,
    missedDays,
    missedFrom,
    checkedToday,
    started,
  };
}

// ---- The log -------------------------------------------------------------

export type CctvLogEntry =
  | { kind: 'event'; at: number; event: CctvEvent; before: number; after: number }
  /** A synthetic line: a day that ended without a check. */
  | { kind: 'missed'; at: number; day: number; before: number; after: number };

/** Every logged event, plus a line for each day that ended without a check,
 *  each with health just before and after. Newest first. */
export function buildCctvLog(events: CctvEvent[], now: number): CctvLogEntry[] {
  const entries: CctvLogEntry[] = [];
  for (const e of events) {
    if (e.at > now) continue;
    const others = events.filter((o) => o.id !== e.id && (o.at < e.at || (o.at === e.at && o.createdAt < e.createdAt)));
    entries.push({
      kind: 'event',
      at: e.at,
      event: e,
      before: cctvStateAt(others, e.at).health,
      after: cctvStateAt([...others, e], e.at).health,
    });
  }

  const past = events.filter((e) => e.at <= now);
  if (past.length) {
    const checkedDays = new Set(past.filter((e) => e.type === 'check').map((e) => dayIndex(e.at)));
    const first = dayIndex(Math.min(...past.map((e) => e.at)));
    const today = dayIndex(now);
    for (let d = first; d < today; d++) {
      if (checkedDays.has(d)) continue;
      const at = dayStart(d + 1);
      entries.push({ kind: 'missed', at, day: d, before: cctvStateAt(events, at - 1).health, after: cctvStateAt(events, at).health });
    }
  }

  return entries.sort((a, b) => b.at - a.at || (a.kind === 'event' && b.kind === 'event' ? b.event.createdAt - a.event.createdAt : 0));
}

export function cctvHealthHistory(events: CctvEvent[], now: number, days = 7): { at: number; health: number }[] {
  const step = 60 * 60 * 1000;
  const out: { at: number; health: number }[] = [];
  for (let t = now - days * 24 * step; t <= now; t += step) out.push({ at: t, health: cctvStateAt(events, t).health });
  if (out[out.length - 1]?.at !== now) out.push({ at: now, health: cctvStateAt(events, now).health });
  return out;
}

// ---- Viewing and exporting ---------------------------------------------------

export type CctvTypeFilter = 'all' | CctvEventType;

/** A missed-check line counts as a "Daily check" entry. */
export function filterCctvLog(log: CctvLogEntry[], range: LogRange, type: CctvTypeFilter, now: number): CctvLogEntry[] {
  const ms = LOG_RANGES.find((r) => r.key === range)?.ms ?? null;
  return log.filter((l) => {
    if (ms !== null && l.at < now - ms) return false;
    if (type === 'all') return true;
    return l.kind === 'event' ? l.event.type === type : type === 'check';
  });
}

export function dayLabel(day: number): string {
  return new Date(dayStart(day)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function cctvLogRows(entries: CctvLogEntry[]): LogRow[] {
  return entries.map((l) => {
    if (l.kind === 'missed') {
      return {
        at: l.at,
        kind: 'Check missed',
        zone: '',
        notes: `No daily check logged for ${dayLabel(l.day)}`,
        by: 'Automatic',
        loggedAt: null,
        before: l.before,
        after: l.after,
      };
    }
    const e = l.event;
    return {
      at: e.at,
      kind: CCTV_LABEL[e.type],
      zone: e.camera ?? '',
      notes: e.note ?? '',
      by: e.createdByName,
      loggedAt: e.createdAt,
      ...(e.edits?.length ? { edits: e.edits } : {}),
      before: l.before,
      after: l.after,
    };
  });
}

/** Every camera named before, most recent first, for the form's suggestions. */
export function knownCameras(events: CctvEvent[]): string[] {
  const latest = new Map<string, { name: string; at: number }>();
  for (const e of events) {
    const name = e.camera?.trim();
    if (!name) continue;
    const key = cameraKey(name);
    const seen = latest.get(key);
    if (!seen || seen.at < e.at) latest.set(key, { name, at: e.at });
  }
  return [...latest.values()].sort((a, b) => b.at - a.at).map((v) => v.name);
}
