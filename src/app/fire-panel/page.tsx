'use client';

// Fire Panel — the panel's "health", kept by the Ops controllers.
//
// Whenever something changes on the fire panel (a fire, a fault, a zone
// disabled or re-enabled) the controller logs it here with a short report.
// Every report goes in the log and moves the health bar; see lib/firePanel
// for the rules. Health is never stored, only worked out from the log, so
// the 24-hour recovery after a fire or fault happens on its own.
//
// Anyone on the team can see it. Anyone but a viewer can log a change.
// Whoever logged something can take it back for 15 minutes, in case of a
// slip; after that only a commander can remove it, since it's a safety
// record.

import React, { useEffect, useMemo, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import {
  Ban,
  Flame,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Power,
  ShieldCheck,
  Timer,
  Pencil,
  Trash2,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/components/ProfileProvider';
import { FirePanelArt, HealthBar } from '@/components/FirePanelArt';
import { Delta, EditHistory, Sparkline, ago, healthInputClass, stamp, toLocalInput } from '@/components/healthLog';
import { canEditEvent, describeChanges, type EditRecord } from '@/lib/healthEdits';
import { featureEnabled, profileName } from '@/lib/teams';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  BAND_COLOUR,
  BAND_LABEL,
  CLEAR_MS,
  EVENT_LABEL,
  HIT,
  MAX_BACKDATE_MS,
  LOG_RANGES,
  filterLog,
  logRows,
  pointsFor,
  buildLog,
  canDeleteEvent,
  formatRemaining,
  healthBand,
  healthHistory,
  knownZones,
  panelStateAt,
  type FireEventType,
  type FirePanelEvent,
  type LogEntry,
  type LogRange,
  type LogTypeFilter,
} from '@/lib/firePanel';

const genId = () => `fpe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const TYPE_ICON: Record<FireEventType, LucideIcon> = { fire: Flame, fault: Wrench, disablement: Ban, enable: Power };
/** Soft tints for the log and the reports list — the bright ones are kept
 *  for the cartoon. */
const TYPE_TINT: Record<FireEventType, string> = {
  fire: 'bg-[#FBDCD5] text-[#A8321F]',
  fault: 'bg-[#FBE8C4] text-[#7A5200]',
  disablement: 'bg-[#F7EDB8] text-[#6B5A00]',
  enable: 'bg-[#D8F0DF] text-[#1E6B3A]',
};

function eventTitle(e: FirePanelEvent): string {
  if (e.type === 'enable') return `Enabled${e.zone ? ` ${e.zone}` : ''}`;
  if (e.type === 'disablement') return `Disabled${e.zone ? ` ${e.zone}` : ''}`;
  return `${EVENT_LABEL[e.type]}${e.zone ? ` · ${e.zone}` : ''}`;
}

// ---- The report form ----------------------------------------------------------

const FORM_TYPES: { type: FireEventType; blurb: string }[] = [
  { type: 'fire', blurb: `−${HIT.fire}%, back 24h after the last fire or fault` },
  { type: 'fault', blurb: `−${HIT.fault}%, back 24h after the last fire or fault` },
  { type: 'disablement', blurb: `−${HIT.disablement}%, until the zone is enabled` },
  { type: 'enable', blurb: 'Gives back what that disablement took' },
];

/** What a report's type may be changed to when it's edited: fires and faults
 *  swap freely, but a disablement or an enable is linked to the other, so
 *  those stay what they are. */
const EDITABLE_TYPES: Record<FireEventType, FireEventType[]> = {
  fire: ['fire', 'fault'],
  fault: ['fire', 'fault'],
  disablement: ['disablement'],
  enable: ['enable'],
};

function ReportForm({
  initialType,
  initialEnables,
  editing,
  events,
  now,
  onClose,
  onSave,
}: {
  initialType: FireEventType;
  initialEnables?: string;
  /** Set when editing an existing report rather than logging a new one. */
  editing?: FirePanelEvent;
  events: FirePanelEvent[];
  now: number;
  onClose: () => void;
  onSave: (draft: { type: FireEventType; at: number; zone: string; note: string; enables?: FirePanelEvent }) => Promise<void>;
}) {
  const [type, setType] = useState<FireEventType>(editing?.type ?? initialType);
  const [zone, setZone] = useState(editing?.zone ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [when, setWhen] = useState(() => toLocalInput(editing?.at ?? now));
  const [enables, setEnables] = useState<string>(initialEnables ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const state = panelStateAt(events, now);
  const open = state.openDisablements;
  const zones = useMemo(() => knownZones(events), [events]);
  // Editing an enable: its disablement is closed (by this very enable), so
  // look it up in the whole log rather than among the open ones.
  const target = editing ? events.find((d) => d.id === editing.enables) : open.find((d) => d.id === enables);
  const allowedTypes = editing ? EDITABLE_TYPES[editing.type] : null;

  // Default the enable picker to the only thing that can be enabled.
  useEffect(() => {
    if (!editing && type === 'enable' && !enables && open.length === 1) setEnables(open[0].id);
  }, [editing, type, enables, open]);

  // The time box only holds minutes. If an edit leaves it alone, keep the
  // original time to the second rather than quietly rounding it.
  const at = editing && when === toLocalInput(editing.at) ? editing.at : new Date(when).getTime();
  const whenValid = Number.isFinite(at) && at <= now + 60_000 && (!!editing || at >= now - MAX_BACKDATE_MS);
  const changed =
    !editing ||
    type !== editing.type ||
    at !== editing.at ||
    zone.trim() !== (editing.zone ?? '').trim() ||
    note.trim() !== (editing.note ?? '').trim();

  // What logging this would do to health now.
  const preview = useMemo(() => {
    if (!whenValid) return null;
    if (type === 'enable' && !target) return null;
    if (editing) {
      // The log as it would be with this report changed, read at now.
      const edited: FirePanelEvent = { ...editing, type, at, zone: zone.trim() || undefined, points: pointsFor({ type }) };
      return { before: state.health, after: panelStateAt([...events.filter((e) => e.id !== editing.id), edited], now).health };
    }
    const draft: FirePanelEvent = {
      id: '__draft__',
      teamId: '',
      type,
      at,
      points: type === 'enable' ? 0 : HIT[type],
      ...(type === 'enable' && target ? { enables: target.id } : {}),
      createdAt: now,
      createdBy: '',
      createdByName: '',
    };
    return { before: state.health, after: panelStateAt([...events, draft], Math.max(now, at)).health };
  }, [type, at, zone, whenValid, target, editing, events, now, state.health]);

  const lateIncident = (type === 'fire' || type === 'fault') && whenValid && now - at >= CLEAR_MS;

  const submit = async () => {
    setError(null);
    if (!whenValid) {
      return setError(editing ? "That time doesn't work: it can't be in the future." : "That time doesn't work: it can't be in the future or more than 7 days ago.");
    }
    if (editing?.type === 'disablement') {
      const enabledBy = events.find((e) => e.type === 'enable' && e.enables === editing.id);
      if (enabledBy && at > enabledBy.at) return setError(`It was enabled at ${stamp(enabledBy.at)}, so it can't have been disabled after that.`);
    }
    if (type === 'disablement' && !zone.trim()) return setError('Which zone or device was disabled?');
    if (type === 'enable' && !target) return setError('Pick which disablement has been enabled.');
    if (type === 'enable' && target && at < target.at) return setError("It can't be enabled before it was disabled.");
    setSaving(true);
    try {
      await onSave({ type, at, zone: zone.trim(), note: note.trim(), enables: target });
    } catch (e) {
      console.error(editing ? 'Could not save the edit:' : 'Could not log fire panel change:', e);
      setError('That did not save. Check your connection and that the Firestore rules have been published.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 backdrop-blur-[2px] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit a fire panel report' : 'Log a fire panel change'}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-card p-6 max-md:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-semibold text-ink">{editing ? 'Edit report' : 'Log a panel change'}</h2>
            <p className="mt-0.5 text-sm text-ink-dim">
              {editing ? 'Your changes are kept in the report\'s history.' : 'What happened on the fire panel?'}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-ink-dim hover:bg-ink/[0.05] hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {FORM_TYPES.map(({ type: t, blurb }) => {
            const Icon = TYPE_ICON[t];
            const on = type === t;
            const locked = !!allowedTypes && !allowedTypes.includes(t);
            const unavailable = locked || (!editing && t === 'enable' && open.length === 0);
            return (
              <button
                key={t}
                onClick={() => setType(t)}
                disabled={unavailable}
                aria-pressed={on}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  on ? 'border-ink bg-ink/[0.04]' : 'border-line hover:border-ink-placeholder'
                }`}
              >
                <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT[t]}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold text-ink">{EVENT_LABEL[t]}</span>
                  <span className="block text-xs leading-snug text-ink-dim">{locked ? "Can't change to this" : unavailable ? 'Nothing is disabled' : blurb}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 space-y-3">
          {type === 'enable' && editing ? (
            <div className="rounded-xl border border-line px-3 py-2.5">
              <p className="text-xs text-ink-dim">Enables</p>
              <p className="text-[15px] font-medium text-ink">{target?.zone || editing.zone || 'Unnamed zone'}</p>
              {target && <p className="text-xs text-ink-dim">Disabled {stamp(target.at)} by {target.createdByName}</p>}
            </div>
          ) : type === 'enable' ? (
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Which has been re-enabled?</p>
              <div className="space-y-1.5">
                {open.map((d) => (
                  <label
                    key={d.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                      enables === d.id ? 'border-ink bg-ink/[0.04]' : 'border-line hover:border-ink-placeholder'
                    }`}
                  >
                    <input type="radio" name="enables" value={d.id} checked={enables === d.id} onChange={() => setEnables(d.id)} className="accent-[#1C1A17]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{d.zone || 'Unnamed zone'}</span>
                      <span className="block text-xs text-ink-dim">
                        Disabled {stamp(d.at)} by {d.createdByName}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-ok-darker">+{pointsFor(d)}%</span>
                  </label>
                ))}
              </div>
            </div>
          ) : (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">
                {type === 'disablement' ? 'Zone or device disabled' : 'Zone or device'}
                {type !== 'disablement' && <span className="font-normal text-ink-dim"> (optional)</span>}
              </span>
              <input
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                list="fire-panel-zones"
                placeholder={type === 'fire' ? 'e.g. Zone 3 — Ballroom' : type === 'fault' ? 'e.g. Detector 2.14, Arcade' : 'e.g. Zone 7 — Scenic kitchen'}
                maxLength={80}
                className={healthInputClass}
              />
              <datalist id="fire-panel-zones">
                {zones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </label>
          )}

          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-ink">
              Notes <span className="font-normal text-ink-dim">(optional)</span>
            </span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={600}
              placeholder={
                type === 'fire'
                  ? 'What happened, and what was done'
                  : type === 'fault'
                    ? 'What the panel showed, who was told'
                    : type === 'disablement'
                      ? 'Why, and for how long'
                      : 'Anything to add'
              }
              className={`${healthInputClass} resize-y`}
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-ink">When</span>
            <input
              type="datetime-local"
              value={when}
              max={toLocalInput(now)}
              min={editing ? undefined : toLocalInput(now - MAX_BACKDATE_MS)}
              onChange={(e) => setWhen(e.target.value)}
              className={healthInputClass}
            />
            <span className="mt-1 block text-xs text-ink-dim">
              {editing ? 'When it actually happened.' : "Change this only if you're logging it late."} The 24-hour clock runs from this time.
            </span>
          </label>
        </div>

        {editing && !changed && <p className="mt-4 text-sm text-ink-dim">Nothing changed yet.</p>}

        {preview && changed && (
          <div className="mt-4 rounded-xl bg-invictus-base px-4 py-3 text-sm text-ink-muted">
            {preview.before === preview.after ? (
              lateIncident ? (
                <>This was more than 24 hours ago, so it goes in the log but health has already recovered from it.</>
              ) : (
                <>Health stays at {preview.after}%.</>
              )
            ) : (
              <>
                Health goes from <span className="font-semibold text-ink">{preview.before}%</span> to{' '}
                <span className="font-semibold text-ink">{preview.after}%</span>.
              </>
            )}
          </div>
        )}

        {error && <p className="mt-3 text-sm font-medium text-danger">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-[10px] border border-line px-4 py-2.5 text-sm font-medium text-ink hover:bg-ink/[0.04]">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={saving || !changed}
            className="flex items-center gap-2 rounded-[10px] bg-ink px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {editing ? 'Save changes' : `Log ${EVENT_LABEL[type].toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- The page -----------------------------------------------------------------


export default function FirePanelPage() {
  const { user } = useAuth();
  const { profile, team, isMaster, loading: profileLoading } = useProfile();
  const teamId = profile?.teamId ?? null;
  const pageEnabled = isMaster || featureEnabled(team?.features, 'firePanel');
  const isCommander = isMaster || profile?.rank === 'commander';
  const canLog = !!user && (isMaster || profile?.rank !== 'viewer');

  const [events, setEvents] = useState<FirePanelEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The 24-hour recovery is time-driven, so the page keeps its own clock.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!teamId) return;
    const q = query(collection(db, 'firePanelEvents'), where('teamId', '==', teamId));
    return onSnapshot(
      q,
      (snap) => {
        setEvents(snap.docs.map((d) => ({ ...(d.data() as FirePanelEvent), id: d.id })));
        setLoaded(true);
        setLoadError(null);
      },
      (err) => {
        console.error('Could not load the fire panel log:', err);
        setLoaded(true);
        setLoadError('The fire panel log could not be loaded. If this is new, the Firestore rules may need publishing.');
      }
    );
  }, [teamId]);

  const state = useMemo(() => panelStateAt(events, now), [events, now]);
  const log = useMemo(() => buildLog(events, now), [events, now]);
  const history = useMemo(() => healthHistory(events, now, 7), [events, now]);
  const band = healthBand(state.health);

  const [form, setForm] = useState<{ type: FireEventType; enables?: string; editing?: FirePanelEvent } | null>(null);
  const [filter, setFilter] = useState<LogTypeFilter>('all');
  const [range, setRange] = useState<LogRange>('all');
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [shown, setShown] = useState(40);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const save = async (draft: { type: FireEventType; at: number; zone: string; note: string; enables?: FirePanelEvent }) => {
    if (!user || !teamId) throw new Error('Not signed in to a team');
    const id = genId();
    const event: FirePanelEvent = {
      id,
      teamId,
      type: draft.type,
      at: draft.at,
      points: draft.type === 'enable' ? 0 : HIT[draft.type],
      ...(draft.type === 'enable' && draft.enables
        ? { enables: draft.enables.id, ...(draft.enables.zone ? { zone: draft.enables.zone } : {}) }
        : draft.zone
          ? { zone: draft.zone }
          : {}),
      ...(draft.note ? { note: draft.note } : {}),
      createdAt: Date.now(),
      createdBy: user.uid,
      createdByName: profileName(profile) !== 'Unknown' ? profileName(profile) : user.displayName || user.email || 'Unknown',
    };
    await setDoc(doc(db, 'firePanelEvents', id), event);
    setForm(null);
  };

  // An edit rewrites the report in place but appends what changed to its
  // history, so the log keeps a true record of what was first filed.
  const saveEdit = async (original: FirePanelEvent, draft: { type: FireEventType; at: number; zone: string; note: string }) => {
    if (!user) throw new Error('Not signed in');
    const changes = describeChanges([
      { label: 'Type', before: EVENT_LABEL[original.type], after: EVENT_LABEL[draft.type] },
      ...(original.type === 'enable' ? [] : [{ label: 'Zone', before: original.zone, after: draft.zone }]),
      { label: 'Time', before: stamp(original.at), after: stamp(draft.at) },
      { label: 'Notes', before: original.note, after: draft.note, quoted: true },
    ]);
    if (!changes.length) {
      setForm(null);
      return;
    }
    const edit: EditRecord = {
      at: Date.now(),
      by: user.uid,
      byName: profileName(profile) !== 'Unknown' ? profileName(profile) : user.displayName || user.email || 'Unknown',
      changes,
    };
    const { zone: _z, note: _n, ...rest } = original;
    const updated: FirePanelEvent = {
      ...rest,
      type: draft.type,
      at: draft.at,
      points: pointsFor({ type: draft.type }),
      // An enable keeps the zone it copied from its disablement.
      ...(original.type === 'enable' ? (original.zone ? { zone: original.zone } : {}) : draft.zone ? { zone: draft.zone } : {}),
      ...(draft.note ? { note: draft.note } : {}),
      edits: [...(original.edits ?? []), edit],
    };
    await setDoc(doc(db, 'firePanelEvents', original.id), updated);
    setForm(null);
  };

  const remove = async (e: FirePanelEvent) => {
    if (confirmDelete !== e.id) {
      setConfirmDelete(e.id);
      return;
    }
    setConfirmDelete(null);
    try {
      await deleteDoc(doc(db, 'firePanelEvents', e.id));
    } catch (err) {
      console.error('Could not remove fire panel report:', err);
    }
  };

  const shell = (body: React.ReactNode) => (
    <main className="min-h-[calc(100vh-var(--chrome-h))] bg-invictus-base font-sans text-ink">{body}</main>
  );

  if (!profileLoading && !pageEnabled) {
    return shell(
      <div className="flex min-h-[60vh] items-center justify-center px-4 text-center">
        <p className="max-w-md text-sm text-ink-dim">The Fire Panel isn&apos;t enabled for your team.</p>
      </div>
    );
  }

  const filtered = filterLog(log, range, filter, now);
  const rangeLabel = LOG_RANGES.find((r) => r.key === range)?.label ?? 'All time';
  const kindLabel = filter === 'all' ? 'All kinds' : `${EVENT_LABEL[filter]}s only`;

  // Exports take exactly what the log is showing: the chosen period and kind.
  const runExport = async (kind: 'xlsx' | 'pdf') => {
    setExporting(kind);
    try {
      const mod = await import('@/lib/healthLogExport');
      const rows = logRows(filtered);
      const n = (k: string) => rows.filter((r) => r.kind === k).length;
      const plural = (c: number, w: string) => `${c} ${w}${c === 1 ? '' : 's'}`;
      const meta = {
        title: 'Fire panel log',
        fileSlug: 'fire-panel-log',
        teamName: team?.name ?? 'INVICTUS',
        rangeLabel,
        kindLabel,
        healthNow: state.health,
        summary:
          `${plural(n('Fire'), 'fire')}, ${plural(n('Fault'), 'fault')}, ${plural(n('Disablement'), 'disablement')}, ` +
          `${plural(n('Enable'), 'enable')} in this period. Scoring: fire -${HIT.fire}%, fault -${HIT.fault}%, disablement -${HIT.disablement}%.`,
        alertKinds: ['Fire'],
        generatedAt: new Date(),
      };
      if (kind === 'xlsx') await mod.exportLogXlsx(rows, meta);
      else await mod.exportLogPdf(rows, meta);
    } catch (err) {
      console.error('Fire panel export failed:', err);
    } finally {
      setExporting(null);
    }
  };
  const recent = log.filter((l): l is Extract<LogEntry, { kind: 'event' }> => l.kind === 'event').slice(0, 5);
  const fires = state.activeIncidents.filter((e) => e.type === 'fire').length;
  const faults = state.activeIncidents.filter((e) => e.type === 'fault').length;
  const incidentLoss = state.activeIncidents.reduce((n, e) => n + pointsFor(e), 0);

  return shell(
    <div className="mx-auto max-w-[1180px] px-9 py-[30px] max-md:px-4 max-md:py-5">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-semibold leading-tight text-ink max-md:text-[24px]">Fire panel</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-ink-dim max-sm:text-[13px]">
            Log anything that changes on the panel. Each report goes in the log and moves the panel&apos;s health.
          </p>
        </div>
        {canLog && (
          <button
            onClick={() => setForm({ type: 'fault' })}
            className="flex items-center gap-2 rounded-[10px] bg-ink px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            <Plus className="h-4 w-4" /> Log a change
          </button>
        )}
      </div>

      {loadError && <p className="mb-4 rounded-xl bg-danger-tint px-4 py-3 text-sm text-danger-deep">{loadError}</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* The panel */}
        <section className="flex flex-col items-center gap-6 rounded-2xl bg-card px-6 pb-8 pt-6 max-md:px-4 max-sm:gap-4 max-sm:px-3 max-sm:pb-5 max-sm:pt-4 xl:justify-center">
          {!loaded && teamId ? (
            <div className="flex h-[480px] items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-ink-dim" />
            </div>
          ) : (
            <>
              <FirePanelArt
                health={state.health}
                fireActive={state.fireActive}
                faultActive={state.faultActive}
                disabledCount={state.openDisablements.length}
                canLog={canLog}
                onPress={(type) => setForm({ type })}
              />
              <div className="flex w-full flex-col items-center gap-2">
                <HealthBar health={state.health} />
                <p className="text-sm text-ink-dim">
                  <span className="text-[22px] font-semibold tabular-nums text-ink max-sm:text-[18px]">{state.health}%</span>{' '}
                  <span className="ml-1 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: BAND_COLOUR[band].screen, color: BAND_COLOUR[band].ink }}>
                    {BAND_LABEL[band]}
                  </span>
                </p>
              </div>
            </>
          )}
        </section>

        <div className="flex flex-col gap-4">
          {/* What's pulling it down */}
          <section className="rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[19px] font-semibold text-ink">Health</h2>
              <span className="text-xs text-ink-dim">Last 7 days</span>
            </div>
            <div className="mt-2">
              <Sparkline points={history} />
            </div>

            {state.activeIncidents.length === 0 && state.openDisablements.length === 0 ? (
              <div className="mt-3 flex items-center gap-3 rounded-xl bg-ok-tint px-4 py-3">
                <ShieldCheck className="h-5 w-5 shrink-0 text-ok-deep" />
                <p className="text-sm text-ok-darker">Nothing is pulling the health down. The panel is at full strength.</p>
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {state.activeIncidents.length > 0 && state.clearAt && (
                  <div className="rounded-xl border border-line px-4 py-3">
                    <div className="flex items-start gap-3">
                      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT[state.fireActive ? 'fire' : 'fault']}`}>
                        {state.fireActive ? <Flame className="h-4 w-4" /> : <Wrench className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-medium text-ink">
                          {[fires && `${fires} fire${fires === 1 ? '' : 's'}`, faults && `${faults} fault${faults === 1 ? '' : 's'}`]
                            .filter(Boolean)
                            .join(' and ')}{' '}
                          in the last 24 hours
                        </p>
                        <p className="mt-0.5 flex items-start gap-1.5 text-[13px] text-ink-dim">
                          <Timer className="mt-[3px] h-3.5 w-3.5 shrink-0" />
                          Back in {formatRemaining(state.clearAt - now)} ({stamp(state.clearAt)}) if nothing else happens
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-danger-deep">−{incidentLoss}%</span>
                    </div>
                  </div>
                )}

                {state.openDisablements.map((d) => (
                  <div key={d.id} className="flex items-center gap-3 rounded-xl border border-line px-4 py-3">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT.disablement}`}>
                      <Ban className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[15px] font-medium text-ink">{d.zone || 'Unnamed zone'} disabled</p>
                      <p className="text-[13px] text-ink-dim">
                        Since {stamp(d.at)} · {d.createdByName}
                        <span className="font-semibold text-danger-deep sm:hidden"> · −{pointsFor(d)}%</span>
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-danger-deep max-sm:hidden">−{pointsFor(d)}%</span>
                    {canLog && (
                      <button
                        onClick={() => setForm({ type: 'enable', enables: d.id })}
                        className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
                      >
                        Enable
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent reports */}
          <section className="rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
            <h2 className="text-[19px] font-semibold text-ink">Recent reports</h2>
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-dim">Nothing logged yet. Press a button on the panel to log the first change.</p>
            ) : (
              <div className="-mx-[26px] -mb-[22px] mt-2 max-md:-mx-4">
                {recent.map(({ event: e }, i) => {
                  const Icon = TYPE_ICON[e.type];
                  return (
                    <div key={e.id} className={`flex items-start gap-3 px-[26px] py-3.5 max-md:px-4 ${i > 0 ? 'border-t border-line-row' : ''}`}>
                      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT[e.type]}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-medium text-ink">{eventTitle(e)}</p>
                        <p className="text-[13px] text-ink-dim">
                          {e.createdByName} · {ago(e.at, now)}
                        </p>
                        {e.note && <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{e.note}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* The full log */}
      <section className="mt-4 rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[19px] font-semibold text-ink">Log</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() => runExport('xlsx')}
              disabled={!!exporting || filtered.length === 0}
              title={filtered.length === 0 ? 'Nothing in this view to export' : `Download ${rangeLabel.toLowerCase()} as an Excel sheet`}
              className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              {exporting === 'xlsx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
              Excel
            </button>
            <button
              onClick={() => runExport('pdf')}
              disabled={!!exporting || filtered.length === 0}
              title={filtered.length === 0 ? 'Nothing in this view to export' : `Download ${rangeLabel.toLowerCase()} as a PDF`}
              className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              {exporting === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              PDF
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1 text-[13px] font-medium text-ink transition-colors hover:border-ink data-[state=open]:border-ink">
                <span className="text-ink-dim">View:</span> {rangeLabel}
                <ChevronDown className="h-3.5 w-3.5 text-ink-dim" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Show the log for</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={range}
                onValueChange={(v) => {
                  setRange(v as LogRange);
                  setShown(40);
                }}
              >
                {LOG_RANGES.map((r) => (
                  <DropdownMenuRadioItem key={r.key} value={r.key} className="cursor-pointer">
                    {r.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'fire', 'fault', 'disablement', 'enable'] as LogTypeFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 text-[13px] font-medium transition-colors ${
                  filter === f ? 'bg-ink text-white' : 'bg-line-fill text-ink-muted hover:text-ink'
                }`}
              >
                {f === 'all' ? 'All' : EVENT_LABEL[f]}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-dim">
            {log.length === 0
              ? 'The log is empty.'
              : range === 'all'
                ? 'Nothing of that kind in the log.'
                : `Nothing ${filter === 'all' ? '' : `of that kind `}logged in the ${rangeLabel.toLowerCase()}.`}
          </p>
        ) : (
          <div className="-mx-[26px] -mb-[22px] mt-3 max-md:-mx-4">
            {filtered.slice(0, shown).map((l, i) => {
              const row = `flex items-start gap-3 px-[26px] py-3.5 max-md:px-4 ${i > 0 ? 'border-t border-line-row' : ''}`;
              if (l.kind === 'cleared') {
                const f = l.run.filter((e) => e.type === 'fire').length;
                const t = l.run.filter((e) => e.type === 'fault').length;
                return (
                  <div key={`clr-${l.at}`} className={row}>
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ok-tint text-ok-deep">
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-ink">24 hours clear: health restored</p>
                      <p className="text-[13px] text-ink-dim">
                        {stamp(l.at)} · {[f && `${f} fire${f === 1 ? '' : 's'}`, t && `${t} fault${t === 1 ? '' : 's'}`].filter(Boolean).join(' and ')} no longer counted
                      </p>
                      <div className="mt-1.5 sm:hidden">
                        <Delta before={l.before} after={l.after} />
                      </div>
                    </div>
                    <div className="max-sm:hidden">
                      <Delta before={l.before} after={l.after} />
                    </div>
                  </div>
                );
              }
              const e = l.event;
              const Icon = TYPE_ICON[e.type];
              const deletable = canDeleteEvent(e, user?.uid, isCommander, now);
              const editable = canEditEvent(e, user?.uid, isCommander, canLog);
              return (
                <div key={e.id} className={row}>
                  <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT[e.type]}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium text-ink">{eventTitle(e)}</p>
                    <p className="text-[13px] text-ink-dim">
                      {stamp(e.at)} · {e.createdByName}
                      {e.createdAt - e.at > 10 * 60_000 && <> · logged {stamp(e.createdAt)}</>}
                    </p>
                    {e.note && <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">{e.note}</p>}
                    <EditHistory edits={e.edits} />
                    <div className="mt-1.5 sm:hidden">
                      <Delta before={l.before} after={l.after} />
                    </div>
                  </div>
                  <div className="max-sm:hidden">
                    <Delta before={l.before} after={l.after} />
                  </div>
                  {editable && (
                    <button
                      onClick={() => setForm({ type: e.type, editing: e })}
                      title="Edit this report"
                      aria-label={`Edit ${eventTitle(e)}`}
                      className="shrink-0 rounded-lg p-1.5 text-ink-placeholder transition-colors hover:bg-ink/[0.05] hover:text-ink"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}
                  {deletable && (
                    <button
                      onClick={() => remove(e)}
                      onMouseLeave={() => setConfirmDelete((c) => (c === e.id ? null : c))}
                      title={confirmDelete === e.id ? 'Click again to remove' : isCommander ? 'Remove this report' : 'Take this back (for 15 minutes after logging)'}
                      aria-label={`Remove ${eventTitle(e)}`}
                      className={`shrink-0 rounded-lg p-1.5 transition-colors ${
                        confirmDelete === e.id ? 'bg-danger text-white' : 'text-ink-placeholder hover:bg-danger-tint hover:text-danger'
                      }`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              );
            })}
            {filtered.length > shown && (
              <div className="border-t border-line-row px-[26px] py-3 text-center max-md:px-4">
                <button onClick={() => setShown((s) => s + 40)} className="text-sm font-medium text-ink hover:underline">
                  Show older
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {form && (
        <ReportForm
          initialType={form.type}
          initialEnables={form.enables}
          editing={form.editing}
          events={events}
          now={Date.now()}
          onClose={() => setForm(null)}
          onSave={(draft) => (form.editing ? saveEdit(form.editing, draft) : save(draft))}
        />
      )}
    </div>
  );
}
