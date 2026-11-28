// The fire panel's "health": a single number, 0–100, that says how well the
// panel is doing right now, worked out from what the Ops controllers have
// logged against it.
//
// The rules, as agreed:
//
//   * Health starts at 100%.
//   * A fire knocks off 30, a fault 10, a disablement 15.
//   * Fires and faults recover on their own: once 24 hours have passed since
//     the last fire or fault was logged, with no new fire or fault in that
//     time, every fire/fault hit comes back and health returns to where it
//     was before. A new fire or fault inside those 24 hours restarts the
//     clock for all of them.
//   * Disablements never recover on their own. Each one is logged against a
//     zone or device, and only logging that zone as re-enabled gives its 15
//     back. Enabling is the only thing that raises health directly.
//
// Everything here is a pure function of the logged events and the current
// time. Nothing is stored as "the health": it is recalculated, so it can
// never drift out of step with the log, and the 24-hour recovery happens on
// its own without anyone having to press anything.

export type FireEventType = 'fire' | 'fault' | 'disablement' | 'enable';
export type FireHitType = Exclude<FireEventType, 'enable'>;

export interface FirePanelEvent {
  id: string;
  teamId: string;
  type: FireEventType;
  /** When it happened on the panel (ms). Usually when it was logged, but a
   *  controller can log something after the fact. The 24-hour clock runs
   *  from this, not from when the report was typed. */
  at: number;
  /** What it took off health, fixed at the time it was logged — so if the
   *  amounts are ever changed, the history doesn't rewrite itself. 0 for an
   *  enable. */
  points: number;
  /** Zone or device. Required for a disablement; copied onto an enable from
   *  the disablement it closes. */
  zone?: string;
  note?: string;
  /** On an enable: the id of the disablement it closes. */
  enables?: string;
  createdAt: number;
  createdBy: string;
  createdByName: string;
}

/** How much each event takes off. */
export const HIT: Record<FireHitType, number> = { fire: 30, fault: 10, disablement: 15 };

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
  enable: 'Enable',
};

// ---- State at a moment -----------------------------------------------------

export interface PanelState {
  /** 0–100. */
  health: number;
  /** Fire and fault events whose hit is still applied. */
  activeIncidents: FirePanelEvent[];
  /** When the active fires/faults all come back, if nothing new is logged.
   *  Null when there are none. */
  clearAt: number | null;
  /** Disablements not yet enabled, oldest first. */
  openDisablements: FirePanelEvent[];
  fireActive: boolean;
  faultActive: boolean;
}

const byTime = (a: FirePanelEvent, b: FirePanelEvent) => a.at - b.at || a.createdAt - b.createdAt;

/**
 * Fires and faults grouped into runs. A run is a sequence where each one came
 * less than 24 hours after the one before; the whole run's hits stay applied
 * until 24 hours after its last event. Exported for the log, which shows the
 * moment each run cleared.
 */
export function incidentRuns(events: FirePanelEvent[]): FirePanelEvent[][] {
  const incidents = events.filter((e) => e.type === 'fire' || e.type === 'fault').sort(byTime);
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

  // Fires and faults: only the run that is still inside its 24 hours counts.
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

  const lost = live.reduce((n, e) => n + e.points, 0) + openDisablements.reduce((n, e) => n + e.points, 0);

  return {
    health: Math.max(0, Math.min(100, 100 - lost)),
    activeIncidents: live,
    clearAt,
    openDisablements,
    fireActive: live.some((e) => e.type === 'fire'),
    faultActive: live.some((e) => e.type === 'fault'),
  };
}

// ---- The log -------------------------------------------------------------

export type LogEntry =
  | { kind: 'event'; at: number; event: FirePanelEvent; before: number; after: number }
  /** A synthetic line: a run of fires/faults reaching 24 hours clear. */
  | { kind: 'cleared'; at: number; run: FirePanelEvent[]; before: number; after: number };

/**
 * Every logged event, plus a line for each time a run of fires/faults cleared,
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

/** Bright, cartoon colours for the bar and the panel's screen. Fixed hex
 *  rather than theme tokens: they're part of the illustration. */
export const BAND_COLOUR: Record<HealthBand, { bar: string; screen: string; ink: string }> = {
  healthy: { bar: '#3BB86A', screen: '#D6F0C9', ink: '#1E5E36' },
  attention: { bar: '#F2B630', screen: '#FBEBB7', ink: '#6B4A00' },
  poor: { bar: '#F07A2A', screen: '#FAD5B4', ink: '#7A3608' },
  critical: { bar: '#E0412F', screen: '#F6C4BC', ink: '#7A1A10' },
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

export function canDeleteEvent(e: FirePanelEvent, uid: string | undefined, isCommander: boolean, now: number): boolean {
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
