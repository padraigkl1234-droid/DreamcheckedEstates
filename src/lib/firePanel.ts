// The fire panel's "health": a single number, 0–100, that says how well the
// panel is doing right now, worked out from what the Ops controllers have
// logged against it.
//
// The rules, as agreed:
//
//   * Health starts at 100%.
//   * A fire knocks off 5, a fault 3, a disablement 5.
//   * Fires recover on their own: once 24 hours have passed since the last
//     fire was logged, with no new fire in that time, every fire's hit comes
//     back. A new fire inside those 24 hours restarts the clock for all.
//   * A fault stays until someone logs it as fixed. (Faults logged before
//     this rule — those without `untilFixed` — keep the old rule: they're
//     grouped with fires and come back 24 hours after the last of them, or
//     sooner if marked fixed.)
//   * Disablements never recover on their own. Each one is logged against a
//     zone or device, and only logging that zone as re-enabled gives its 15
//     back. Enabling is the only thing that raises health directly.
//
// The amounts come from HIT below, applied to every report in the log
// whenever health is worked out. Change them and the whole history follows,
// rather than older reports keeping whatever they were logged at.
//
// Everything here is a pure function of the logged events and the current
// time. Nothing is stored as "the health": it is recalculated, so it can
// never drift out of step with the log, and the 24-hour recovery happens on
// its own without anyone having to press anything.

import type { EditRecord } from '@/lib/healthEdits';

export type FireEventType =
  | 'fire'
  | 'fault'
  | 'disablement'
  | 'enable'
  /** A fault marked fixed. */
  | 'fixed'
  /** A progress note on an open fault. */
  | 'faultUpdate'
  /** The panel put into event mode (haze, smoke), and taken out again. */
  | 'event'
  | 'eventEnd'
  /** The weekly call-point test. */
  | 'test';
export type FireHitType = 'fire' | 'fault' | 'disablement';

export type DisablementScope = 'part' | 'zone' | 'sounders' | 'outputs';
export const SCOPE_LABEL: Record<DisablementScope, string> = {
  part: 'Part of zone — specific detector heads',
  zone: 'Whole zone',
  sounders: 'Sounders only',
  outputs: 'Outputs / cause & effect',
};
export const SCOPE_SHORT: Record<DisablementScope, string> = {
  part: 'Part disablement · detector heads',
  zone: 'Whole zone',
  sounders: 'Sounders only',
  outputs: 'Outputs / cause & effect',
};
export const COVER_MEASURES: { id: string; label: string }[] = [
  { id: 'patrol', label: 'Fire patrols' },
  { id: 'watch', label: 'Fire watch' },
  { id: 'staff', label: 'Area closed / staffed' },
  { id: 'other', label: 'Other' },
];
export const coverLabel = (id: string) => COVER_MEASURES.find((c) => c.id === id)?.label ?? id;

export type FireOutcome = 'falseEquipment' | 'falseHaze' | 'falseMalicious' | 'real';
export const OUTCOME_LABEL: Record<FireOutcome, string> = {
  falseEquipment: 'False alarm — equipment',
  falseHaze: 'False alarm — haze / smoke',
  falseMalicious: 'False alarm — malicious',
  real: 'Real fire',
};
export type Evacuation = 'none' | 'zone' | 'full';
export const EVACUATION_LABEL: Record<Evacuation, string> = { none: 'None', zone: 'Zone only', full: 'Full site' };

/** The zone name for anything that isn't one zone. */
export const WHOLE_PANEL = 'Whole panel';

export interface FirePanelEvent {
  id: string;
  teamId: string;
  type: FireEventType;
  /** When it happened on the panel (ms). Usually when it was logged, but a
   *  controller can log something after the fact. The 24-hour clock runs
   *  from this, not from when the report was typed. */
  at: number;
  /** What it took off health when it was logged, kept for the record. Health
   *  itself is worked out from HIT, not from this. 0 for an enable. */
  points: number;
  /** Zone or device. Required for a disablement; copied onto an enable from
   *  the disablement it closes. */
  zone?: string;
  note?: string;
  /** On an enable: the id of the disablement it closes. */
  enables?: string;
  /** On a fault: it counts until fixed (the current rule). */
  untilFixed?: boolean;
  /** On a fixed: the fault it fixes. On a faultUpdate: the fault it's about. */
  fixes?: string;
  updates?: string;
  /** On an eventEnd: the event mode it ends. */
  ends?: string;

  // Disablement
  disablementScope?: DisablementScope;
  coverMeasures?: string[];
  plannedReenableAt?: number;
  authorisedBy?: string;
  // Fire
  outcome?: FireOutcome;
  evacuation?: Evacuation;
  fireServiceAttended?: boolean;
  // Event mode
  eventName?: string;
  eventModeEndsAt?: number;
  // Weekly test
  callPointRef?: string;
  testResult?: 'pass' | 'fail';
  // Anything
  contractorNotified?: boolean;
  contractorName?: string;
  jobReference?: string;
  createdAt: number;
  createdBy: string;
  createdByName: string;
  /** Every change made after it was filed, oldest first. */
  edits?: EditRecord[];
}

/** How much each event takes off. */
export const HIT: Record<FireHitType, number> = { fire: 5, fault: 3, disablement: 5 };

/** What an event is worth now: its type's amount, never the stored figure. */
export function pointsFor(e: Pick<FirePanelEvent, 'type'>): number {
  return e.type === 'fire' || e.type === 'fault' || e.type === 'disablement' ? HIT[e.type] : 0;
}

/** A fault logged before faults counted until fixed: it follows the old
 *  24-hour rule, grouped with fires. */
export const isLegacyFault = (e: Pick<FirePanelEvent, 'type' | 'untilFixed'>) => e.type === 'fault' && !e.untilFixed;

/** How long the panel has to stay free of fires and faults before their hits
 *  come back. */
export const CLEAR_MS = 24 * 60 * 60 * 1000;

/** How far back a controller may date an event they're logging late. */
export const MAX_BACKDATE_MS = 7 * 24 * 60 * 60 * 1000;

/** A logger may take back their own report within this window, in case of a
 *  slip. After that only a commander can remove it: it's a safety record. */
export const SELF_DELETE_MS = 15 * 60 * 1000;

export const EVENT_LABEL: Record<FireEventType, string> = {
  fire: 'Fire',
  fault: 'Fault',
  disablement: 'Disablement',
  enable: 'Re-enabled',
  fixed: 'Fault fixed',
  faultUpdate: 'Fault update',
  event: 'Event mode',
  eventEnd: 'Event mode ended',
  test: 'Weekly test',
};

// ---- State at a moment -----------------------------------------------------

export interface OpenFault {
  fault: FirePanelEvent;
  /** Progress notes logged against it, oldest first. */
  updates: FirePanelEvent[];
  /** For an old-rule fault: when its hit runs out on its own. */
  expiresAt: number | null;
}

export interface PanelState {
  /** 0–100. */
  health: number;
  /** Fires (and old-rule faults) in the 24-hour run still applied. */
  activeIncidents: FirePanelEvent[];
  /** When that run comes back, if nothing new is logged. Null when none. */
  clearAt: number | null;
  /** Disablements not yet enabled, oldest first. */
  openDisablements: FirePanelEvent[];
  /** Faults still counting, oldest first. */
  openFaults: OpenFault[];
  fireActive: boolean;
  faultActive: boolean;
  /** Event mode, if it's on. */
  activeEvent: FirePanelEvent | null;
}

const byTime = (a: FirePanelEvent, b: FirePanelEvent) => a.at - b.at || a.createdAt - b.createdAt;

/**
 * Fires and faults grouped into runs. A run is a sequence where each one came
 * less than 24 hours after the one before; the whole run's hits stay applied
 * until 24 hours after its last event. Exported for the log, which shows the
 * moment each run cleared.
 */
export function incidentRuns(events: FirePanelEvent[]): FirePanelEvent[][] {
  const fixedIds = new Set(events.filter((e) => e.type === 'fixed' && e.fixes).map((e) => e.fixes as string));
  const incidents = events.filter((e) => e.type === 'fire' || (isLegacyFault(e) && !fixedIds.has(e.id))).sort(byTime);
  const runs: FirePanelEvent[][] = [];
  for (const e of incidents) {
    const run = runs[runs.length - 1];
    if (run && e.at - run[run.length - 1].at < CLEAR_MS) run.push(e);
    else runs.push([e]);
  }
  return runs;
}

/** The panel as it stood at `now`. Events dated after `now` are ignored. */
export function panelStateAt(allEvents: FirePanelEvent[], now: number): PanelState {
  const events = allEvents.filter((e) => e.at <= now);

  // Fires (and old-rule faults): only the run still inside its 24 hours counts.
  // Runs are separated by 24-hour gaps by construction, so at most one — the
  // latest — can be live.
  const runs = incidentRuns(events);
  const last = runs[runs.length - 1];
  const live = last && now - last[last.length - 1].at < CLEAR_MS ? last : [];
  const clearAt = live.length ? live[live.length - 1].at + CLEAR_MS : null;

  // Disablements: open until an enable names them. An enable that names
  // something already enabled (or deleted) does nothing.
  const enabledIds = new Set(events.filter((e) => e.type === 'enable' && e.enables).map((e) => e.enables as string));
  const openDisablements = events.filter((e) => e.type === 'disablement' && !enabledIds.has(e.id)).sort(byTime);

  // Faults under the current rule: open until a fixed names them.
  const fixedIds = new Set(events.filter((e) => e.type === 'fixed' && e.fixes).map((e) => e.fixes as string));
  const untilFixed = events.filter((e) => e.type === 'fault' && e.untilFixed && !fixedIds.has(e.id));
  const faults = [...untilFixed, ...live.filter((e) => e.type === 'fault')].sort(byTime);
  const openFaults: OpenFault[] = faults.map((f) => ({
    fault: f,
    updates: events.filter((u) => u.type === 'faultUpdate' && u.updates === f.id).sort(byTime),
    expiresAt: f.untilFixed ? null : clearAt,
  }));

  // Event mode: on from an 'event' until an 'eventEnd' names it.
  const endedIds = new Set(events.filter((e) => e.type === 'eventEnd' && e.ends).map((e) => e.ends as string));
  const activeEvent = events.filter((e) => e.type === 'event' && !endedIds.has(e.id)).sort(byTime).pop() ?? null;

  const lost =
    live.reduce((n, e) => n + pointsFor(e), 0) +
    untilFixed.reduce((n, e) => n + pointsFor(e), 0) +
    openDisablements.reduce((n, e) => n + pointsFor(e), 0);

  return {
    health: Math.max(0, Math.min(100, 100 - lost)),
    activeIncidents: live,
    clearAt,
    openDisablements,
    openFaults,
    fireActive: live.some((e) => e.type === 'fire'),
    faultActive: openFaults.length > 0,
    activeEvent,
  };
}

// ---- The log -------------------------------------------------------------

export type LogEntry =
  | { kind: 'event'; at: number; event: FirePanelEvent; before: number; after: number }
  /** A synthetic line: a run of fires/faults reaching 24 hours clear. */
  | { kind: 'cleared'; at: number; run: FirePanelEvent[]; before: number; after: number };

/**
 * Every logged event, plus a line for each time a run of fires cleared,
 * each with the health just before and just after. Newest first.
 */
export function buildLog(events: FirePanelEvent[], now: number): LogEntry[] {
  const healthAt = (t: number) => panelStateAt(events, t).health;
  const entries: LogEntry[] = [];

  for (const e of events) {
    if (e.at > now) continue;
    // Just before = everything strictly earlier, plus anything at the same
    // instant that was logged before this one.
    const others = events.filter((o) => o.id !== e.id && (o.at < e.at || (o.at === e.at && o.createdAt < e.createdAt)));
    const before = panelStateAt(others, e.at).health;
    const after = panelStateAt([...others, e], e.at).health;
    entries.push({ kind: 'event', at: e.at, event: e, before, after });
  }

  for (const run of incidentRuns(events)) {
    const at = run[run.length - 1].at + CLEAR_MS;
    if (at > now) continue;
    entries.push({ kind: 'cleared', at, run, before: healthAt(at - 1), after: healthAt(at) });
  }

  return entries.sort((a, b) => b.at - a.at || (a.kind === 'event' && b.kind === 'event' ? b.event.createdAt - a.event.createdAt : 0));
}

/** Health over the last `days` days, one point per hour, oldest first. */
export function healthHistory(events: FirePanelEvent[], now: number, days = 7): { at: number; health: number }[] {
  const step = 60 * 60 * 1000;
  const start = now - days * 24 * step;
  const out: { at: number; health: number }[] = [];
  for (let t = start; t <= now; t += step) out.push({ at: t, health: panelStateAt(events, t).health });
  if (out[out.length - 1]?.at !== now) out.push({ at: now, health: panelStateAt(events, now).health });
  return out;
}

// ---- Viewing a slice of the log --------------------------------------------

export type LogRange = '24h' | '7d' | '30d' | '12m' | 'all';

export const LOG_RANGES: { key: LogRange; label: string; ms: number | null }[] = [
  { key: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 },
  { key: '7d', label: 'Last 7 days', ms: 7 * 24 * 60 * 60 * 1000 },
  { key: '30d', label: 'Last 30 days', ms: 30 * 24 * 60 * 60 * 1000 },
  { key: '12m', label: 'Last 12 months', ms: 365 * 24 * 60 * 60 * 1000 },
  { key: 'all', label: 'All time', ms: null },
];

/** The log's filter chips. Each covers the entries that belong with it: a
 *  fault's updates and fix with Fault, the end of event mode with Event
 *  mode, a "24 hours clear" line with what it cleared. */
export type LogTypeFilter = 'all' | 'fire' | 'fault' | 'disablement' | 'enable' | 'event' | 'test';

const FILTER_OF: Record<FireEventType, Exclude<LogTypeFilter, 'all'>> = {
  fire: 'fire',
  fault: 'fault',
  fixed: 'fault',
  faultUpdate: 'fault',
  disablement: 'disablement',
  enable: 'enable',
  event: 'event',
  eventEnd: 'event',
  test: 'test',
};

export function filterLog(log: LogEntry[], range: LogRange, type: LogTypeFilter, now: number): LogEntry[] {
  const ms = LOG_RANGES.find((r) => r.key === range)?.ms ?? null;
  return log.filter((l) => {
    if (ms !== null && l.at < now - ms) return false;
    if (type === 'all') return true;
    return l.kind === 'event' ? FILTER_OF[l.event.type] === type : l.run.some((e) => e.type === type);
  });
}

const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** A report's structured details as short phrases, for the log and exports. */
export function fireDetails(e: FirePanelEvent): string[] {
  const out: string[] = [];
  if (e.type === 'disablement') {
    if (e.disablementScope) out.push(SCOPE_SHORT[e.disablementScope]);
    if (e.coverMeasures?.length) out.push(`Cover: ${e.coverMeasures.map(coverLabel).join(', ')}`);
    if (e.authorisedBy) out.push(`Authorised by ${e.authorisedBy}`);
    if (e.plannedReenableAt) out.push(`Re-enable planned ${when(e.plannedReenableAt)}`);
  }
  if (e.type === 'fire') {
    if (e.outcome) out.push(OUTCOME_LABEL[e.outcome]);
    if (e.evacuation && e.evacuation !== 'none') out.push(`Evacuation: ${EVACUATION_LABEL[e.evacuation].toLowerCase()}`);
    if (e.fireServiceAttended) out.push('Fire service attended');
  }
  if (e.type === 'event') {
    if (e.eventName) out.push(e.eventName);
    if (e.eventModeEndsAt) out.push(`Back to normal by ${when(e.eventModeEndsAt)}`);
  }
  if (e.type === 'test') {
    if (e.callPointRef) out.push(`Call point ${e.callPointRef}`);
    if (e.testResult) out.push(e.testResult === 'pass' ? 'Pass' : 'Fail');
  }
  if (e.contractorNotified || e.contractorName || e.jobReference) {
    const who = e.contractorName ? ` (${e.contractorName})` : '';
    const ref = e.jobReference ? `, job ${e.jobReference}` : '';
    out.push(`${e.contractorNotified ? 'Contractor notified' : 'Contractor'}${who}${ref}`);
  }
  return out;
}

/** One flat row per log line, the shape both exports use. */
export interface LogRow {
  /** The report's edit history, if it has one. */
  edits?: EditRecord[];
  at: number;
  kind: string;
  zone: string;
  notes: string;
  by: string;
  loggedAt: number | null;
  before: number;
  after: number;
}

export function logRows(entries: LogEntry[]): LogRow[] {
  return entries.map((l) => {
    if (l.kind === 'cleared') {
      const f = l.run.filter((e) => e.type === 'fire').length;
      const t = l.run.filter((e) => e.type === 'fault').length;
      const what = [f && `${f} fire${f === 1 ? '' : 's'}`, t && `${t} fault${t === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
      return {
        at: l.at,
        kind: '24 hours clear',
        zone: '',
        notes: `Health restored: ${what} no longer counted`,
        by: 'Automatic',
        loggedAt: null,
        before: l.before,
        after: l.after,
      };
    }
    const e = l.event;
    return {
      at: e.at,
      kind: EVENT_LABEL[e.type],
      zone: e.zone ?? '',
      notes: fireDetails(e).concat(e.note ? [e.note] : []).join(' · '),
      by: e.createdByName,
      loggedAt: e.createdAt,
      ...(e.edits?.length ? { edits: e.edits } : {}),
      before: l.before,
      after: l.after,
    };
  });
}

// ---- Presentation helpers -------------------------------------------------

export type HealthBand = 'healthy' | 'attention' | 'poor' | 'critical';

export function healthBand(health: number): HealthBand {
  if (health >= 80) return 'healthy';
  if (health >= 50) return 'attention';
  if (health >= 25) return 'poor';
  return 'critical';
}

export const BAND_LABEL: Record<HealthBand, string> = {
  healthy: 'Healthy',
  attention: 'Needs attention',
  poor: 'Poor',
  critical: 'Critical',
};

/** "13h 20m", "45m", "under a minute". */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return 'now';
  const mins = Math.ceil(ms / 60_000);
  if (mins < 1) return 'under a minute';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Shared by the Fire Panel and CCTV logs: whoever filed a report can take
 *  it back for SELF_DELETE_MS, a commander any time. */
export function canDeleteEvent(
  e: Pick<FirePanelEvent, 'createdBy' | 'createdAt'>,
  uid: string | undefined,
  isCommander: boolean,
  now: number
): boolean {
  if (isCommander) return true;
  return !!uid && e.createdBy === uid && now - e.createdAt < SELF_DELETE_MS;
}

/** Every zone name used before, most recent first, for the form's suggestions. */
export function knownZones(events: FirePanelEvent[]): string[] {
  const seen = new Map<string, number>();
  for (const e of events) {
    const z = e.zone?.trim();
    if (!z) continue;
    const key = z.toLowerCase();
    if (!seen.has(key) || (seen.get(key) as number) < e.at) seen.set(key, e.at);
  }
  const original = new Map<string, string>();
  for (const e of [...events].sort(byTime)) {
    const z = e.zone?.trim();
    if (z) original.set(z.toLowerCase(), z);
  }
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => original.get(k) as string);
}
