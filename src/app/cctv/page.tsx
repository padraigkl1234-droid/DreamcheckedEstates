'use client';

// CCTV — the cameras' "health", kept by the Ops controllers. The same shape
// as the Fire Panel page: a cartoon at the centre with health, what's pulling
// it down, recent reports and the full log around it. The rules are its own
// (see lib/cctv): cameras down or with issues stay until restored, and each
// day that ends without a daily check costs health until the next check.
//
// Anyone on the team can see it; anyone but a viewer can log. Whoever logged
// something can take it back for 15 minutes, then only a commander can.

import React, { useEffect, useMemo, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import {
  CalendarX,
  ChevronDown,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Pencil,
  Trash2,
  VideoOff,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/components/ProfileProvider';
import { CctvArt } from '@/components/CctvArt';
import { HealthBar } from '@/components/FirePanelArt';
import { Delta, EditHistory, Sparkline, ago, healthInputClass, stamp, toLocalInput } from '@/components/healthLog';
import { canEditEvent, describeChanges, type EditRecord } from '@/lib/healthEdits';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { featureEnabled, profileName } from '@/lib/teams';
import {
  BAND_COLOUR,
  BAND_LABEL,
  LOG_RANGES,
  MAX_BACKDATE_MS,
  canDeleteEvent,
  healthBand,
  type LogRange,
} from '@/lib/firePanel';
import {
  CCTV_HIT,
  CCTV_LABEL,
  buildCctvLog,
  cctvHealthHistory,
  cctvLogRows,
  cctvPoints,
  cctvStateAt,
  dayLabel,
  filterCctvLog,
  knownCameras,
  type CameraFaults,
  type CctvEvent,
  type CctvEventType,
  type CctvLogEntry,
  type CctvTypeFilter,
} from '@/lib/cctv';

const genId = () => `cctv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const TYPE_ICON: Record<CctvEventType, LucideIcon> = { down: VideoOff, issue: Wrench, restored: RotateCcw, check: ClipboardCheck };
const TYPE_TINT: Record<CctvEventType, string> = {
  down: 'bg-[#FBDCD5] text-[#A8321F]',
  issue: 'bg-[#FBE8C4] text-[#7A5200]',
  restored: 'bg-[#D8F0DF] text-[#1E6B3A]',
  check: 'bg-[#DCE8FB] text-[#244D8F]',
};

function eventTitle(e: CctvEvent): string {
  if (e.type === 'restored') return `Restored${e.camera ? ` ${e.camera}` : ''}`;
  if (e.type === 'check') return 'Daily check done';
  return `${CCTV_LABEL[e.type]}${e.camera ? ` · ${e.camera}` : ''}`;
}

function faultChips(c: CameraFaults): string {
  const downs = c.items.filter((i) => i.type === 'down').length;
  const issues = c.items.filter((i) => i.type === 'issue').length;
  return [downs && 'Down', issues && (issues === 1 ? 'Issue' : `${issues} issues`)].filter(Boolean).join(' · ');
}

// ---- The report form ----------------------------------------------------------

const FORM_TYPES: { type: CctvEventType; blurb: string }[] = [
  { type: 'down', blurb: `−${CCTV_HIT.down}%, until the camera is restored` },
  { type: 'issue', blurb: `−${CCTV_HIT.issue}%, until the camera is restored` },
  { type: 'restored', blurb: 'Clears everything open on that camera' },
  { type: 'check', blurb: `Gives back any missed days (−${CCTV_HIT.missedCheck}% each)` },
];

/** What a report's type may be changed to when it's edited: a camera down
 *  and an issue swap freely; a restore is tied to what it restored, and a
 *  check is a check. */
const EDITABLE_TYPES: Record<CctvEventType, CctvEventType[]> = {
  down: ['down', 'issue'],
  issue: ['down', 'issue'],
  restored: ['restored'],
  check: ['check'],
};

function ReportForm({
  initialType,
  initialCamera,
  editing,
  events,
  now,
  onClose,
  onSave,
}: {
  initialType: CctvEventType;
  initialCamera?: string;
  /** Set when editing an existing report rather than logging a new one. */
  editing?: CctvEvent;
  events: CctvEvent[];
  now: number;
  onClose: () => void;
  onSave: (draft: { type: CctvEventType; at: number; camera: string; note: string; restores?: CameraFaults }) => Promise<void>;
}) {
  const [type, setType] = useState<CctvEventType>(editing?.type ?? initialType);
  const [camera, setCamera] = useState(editing?.camera ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [when, setWhen] = useState(() => toLocalInput(editing?.at ?? now));
  const [restoreKey, setRestoreKey] = useState<string>(initialCamera ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const state = cctvStateAt(events, now);
  const cameras = useMemo(() => knownCameras(events), [events]);
  const target = editing ? undefined : state.cameras.find((c) => c.key === restoreKey);
  // Editing a restore: what it closed is no longer open, so find it in the log.
  const restoredItems = editing?.type === 'restored' ? events.filter((e) => editing.restores?.includes(e.id)) : [];
  const allowedTypes = editing ? EDITABLE_TYPES[editing.type] : null;

  useEffect(() => {
    if (!editing && type === 'restored' && !restoreKey && state.cameras.length === 1) setRestoreKey(state.cameras[0].key);
  }, [editing, type, restoreKey, state.cameras]);

  // The time box only holds minutes. If an edit leaves it alone, keep the
  // original time to the second rather than quietly rounding it.
  const at = editing && when === toLocalInput(editing.at) ? editing.at : new Date(when).getTime();
  const whenValid = Number.isFinite(at) && at <= now + 60_000 && (!!editing || at >= now - MAX_BACKDATE_MS);
  const changed =
    !editing ||
    type !== editing.type ||
    at !== editing.at ||
    camera.trim() !== (editing.camera ?? '').trim() ||
    note.trim() !== (editing.note ?? '').trim();

  const preview = useMemo(() => {
    if (!whenValid) return null;
    if (editing) {
      const edited: CctvEvent = { ...editing, type, at, camera: camera.trim() || editing.camera };
      return { before: state.health, after: cctvStateAt([...events.filter((e) => e.id !== editing.id), edited], now).health };
    }
    if (type === 'restored' && !target) return null;
    const draft: CctvEvent = {
      id: '__draft__',
      teamId: '',
      type,
      at,
      points: 0,
      ...(type === 'restored' && target ? { restores: target.items.map((i) => i.id) } : {}),
      createdAt: now,
      createdBy: '',
      createdByName: '',
    };
    return { before: state.health, after: cctvStateAt([...events, draft], Math.max(now, at)).health };
  }, [type, at, camera, whenValid, target, editing, events, now, state.health]);

  const submit = async () => {
    setError(null);
    if (!whenValid) {
      return setError(editing ? "That time doesn't work: it can't be in the future." : "That time doesn't work: it can't be in the future or more than 7 days ago.");
    }
    if ((type === 'down' || type === 'issue') && !camera.trim()) return setError('Which camera?');
    if (editing?.type === 'restored' && restoredItems.length && at < Math.max(...restoredItems.map((i) => i.at))) {
      return setError("It can't be restored before the problem was logged.");
    }
    if (editing && (editing.type === 'down' || editing.type === 'issue')) {
      const restoredBy = events.find((e) => e.type === 'restored' && e.restores?.includes(editing.id));
      if (restoredBy && at > restoredBy.at) return setError(`It was restored at ${stamp(restoredBy.at)}, so it can't have happened after that.`);
    }
    if (!editing && type === 'restored' && !target) return setError('Pick which camera has been restored.');
    if (type === 'restored' && target && at < Math.max(...target.items.map((i) => i.at))) {
      return setError("It can't be restored before the problem was logged.");
    }
    setSaving(true);
    try {
      await onSave({ type, at, camera: camera.trim(), note: note.trim(), restores: target });
    } catch (e) {
      console.error(editing ? 'Could not save the edit:' : 'Could not log CCTV change:', e);
      setError('That did not save. Check your connection and that the Firestore rules have been published.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 backdrop-blur-[2px] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit a CCTV report' : 'Log a CCTV change'}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-card p-6 max-md:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-semibold text-ink">{editing ? 'Edit report' : 'Log a CCTV change'}</h2>
            <p className="mt-0.5 text-sm text-ink-dim">{editing ? "Your changes are kept in the report's history." : 'What happened with the cameras?'}</p>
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
            const unavailable = locked || (!editing && t === 'restored' && state.cameras.length === 0);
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
                  <span className="block text-[15px] font-semibold text-ink">{CCTV_LABEL[t]}</span>
                  <span className="block text-xs leading-snug text-ink-dim">{locked ? "Can't change to this" : unavailable ? 'Nothing to restore' : blurb}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 space-y-3">
          {type === 'restored' && editing ? (
            <div className="rounded-xl border border-line px-3 py-2.5">
              <p className="text-xs text-ink-dim">Restored</p>
              <p className="text-[15px] font-medium text-ink">{editing.camera || 'Unnamed camera'}</p>
              {restoredItems.length > 0 && (
                <p className="text-xs text-ink-dim">
                  Cleared {restoredItems.length} report{restoredItems.length === 1 ? '' : 's'} logged from {stamp(Math.min(...restoredItems.map((i) => i.at)))}
                </p>
              )}
            </div>
          ) : type === 'restored' ? (
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Which camera is back?</p>
              <div className="space-y-1.5">
                {state.cameras.map((c) => (
                  <label
                    key={c.key}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                      restoreKey === c.key ? 'border-ink bg-ink/[0.04]' : 'border-line hover:border-ink-placeholder'
                    }`}
                  >
                    <input type="radio" name="restores" checked={restoreKey === c.key} onChange={() => setRestoreKey(c.key)} className="accent-[#1C1A17]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{c.camera}</span>
                      <span className="block text-xs text-ink-dim">
                        {faultChips(c)} · since {stamp(c.items[0].at)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-ok-darker">+{c.points}%</span>
                  </label>
                ))}
              </div>
            </div>
          ) : type !== 'check' ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">Camera</span>
              <input
                value={camera}
                onChange={(e) => setCamera(e.target.value)}
                list="cctv-cameras"
                placeholder="e.g. Cam 12 — Main gate"
                maxLength={80}
                className={healthInputClass}
              />
              <datalist id="cctv-cameras">
                {cameras.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          ) : null}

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
                type === 'down'
                  ? 'No picture, no power, lens covered…'
                  : type === 'issue'
                    ? 'Blurry, mis-aimed, IR not working…'
                    : type === 'restored'
                      ? 'What fixed it'
                      : 'All cameras checked; anything to note'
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
              {type === 'check' ? 'A check counts for the day of this time. ' : ''}
              {editing ? 'When it actually happened.' : "Change this only if you're logging it late."}
            </span>
          </label>
        </div>

        {editing && !changed && <p className="mt-4 text-sm text-ink-dim">Nothing changed yet.</p>}

        {preview && changed && (
          <div className="mt-4 rounded-xl bg-invictus-base px-4 py-3 text-sm text-ink-muted">
            {preview.before === preview.after ? (
              <>Health stays at {preview.after}%.</>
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
            {editing ? 'Save changes' : `Log ${CCTV_LABEL[type].toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- The page -----------------------------------------------------------------

export default function CctvPage() {
  const { user } = useAuth();
  const { profile, team, isMaster, loading: profileLoading } = useProfile();
  const teamId = profile?.teamId ?? null;
  const pageEnabled = isMaster || featureEnabled(team?.features, 'cctv');
  const isCommander = isMaster || profile?.rank === 'commander';
  const canLog = !!user && (isMaster || profile?.rank !== 'viewer');

  const [events, setEvents] = useState<CctvEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Missed checks land at midnight, so the page keeps its own clock.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!teamId) return;
    const q = query(collection(db, 'cctvEvents'), where('teamId', '==', teamId));
    return onSnapshot(
      q,
      (snap) => {
        setEvents(snap.docs.map((d) => ({ ...(d.data() as CctvEvent), id: d.id })));
        setLoaded(true);
        setLoadError(null);
      },
      (err) => {
        console.error('Could not load the CCTV log:', err);
        setLoaded(true);
        setLoadError('The CCTV log could not be loaded. If this is new, the Firestore rules may need publishing.');
      }
    );
  }, [teamId]);

  const state = useMemo(() => cctvStateAt(events, now), [events, now]);
  const log = useMemo(() => buildCctvLog(events, now), [events, now]);
  const history = useMemo(() => cctvHealthHistory(events, now, 7), [events, now]);
  const band = healthBand(state.health);

  const [form, setForm] = useState<{ type: CctvEventType; camera?: string; editing?: CctvEvent } | null>(null);
  const [filter, setFilter] = useState<CctvTypeFilter>('all');
  const [range, setRange] = useState<LogRange>('all');
  const [shown, setShown] = useState(40);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const save = async (draft: { type: CctvEventType; at: number; camera: string; note: string; restores?: CameraFaults }) => {
    if (!user || !teamId) throw new Error('Not signed in to a team');
    const id = genId();
    const event: CctvEvent = {
      id,
      teamId,
      type: draft.type,
      at: draft.at,
      points: cctvPoints({ type: draft.type }),
      ...(draft.type === 'restored' && draft.restores
        ? { camera: draft.restores.camera, restores: draft.restores.items.map((i) => i.id) }
        : draft.type !== 'check' && draft.camera
          ? { camera: draft.camera }
          : {}),
      ...(draft.note ? { note: draft.note } : {}),
      createdAt: Date.now(),
      createdBy: user.uid,
      createdByName: profileName(profile) !== 'Unknown' ? profileName(profile) : user.displayName || user.email || 'Unknown',
    };
    await setDoc(doc(db, 'cctvEvents', id), event);
    setForm(null);
  };

  // An edit rewrites the report in place but appends what changed to its
  // history, so the log keeps a true record of what was first filed.
  const saveEdit = async (original: CctvEvent, draft: { type: CctvEventType; at: number; camera: string; note: string }) => {
    if (!user) throw new Error('Not signed in');
    const cameraEditable = original.type === 'down' || original.type === 'issue';
    const changes = describeChanges([
      { label: 'Type', before: CCTV_LABEL[original.type], after: CCTV_LABEL[draft.type] },
      ...(cameraEditable ? [{ label: 'Camera', before: original.camera, after: draft.camera }] : []),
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
    const { note: _n, ...rest } = original;
    const updated: CctvEvent = {
      ...rest,
      type: draft.type,
      at: draft.at,
      points: cctvPoints({ type: draft.type }),
      ...(cameraEditable && draft.camera ? { camera: draft.camera } : {}),
      ...(draft.note ? { note: draft.note } : {}),
      edits: [...(original.edits ?? []), edit],
    };
    await setDoc(doc(db, 'cctvEvents', original.id), updated);
    setForm(null);
  };

  const remove = async (e: CctvEvent) => {
    if (confirmDelete !== e.id) {
      setConfirmDelete(e.id);
      return;
    }
    setConfirmDelete(null);
    try {
      await deleteDoc(doc(db, 'cctvEvents', e.id));
    } catch (err) {
      console.error('Could not remove CCTV report:', err);
    }
  };

  const shell = (body: React.ReactNode) => <main className="min-h-[calc(100vh-var(--chrome-h))] bg-invictus-base font-sans text-ink">{body}</main>;

  if (!profileLoading && !pageEnabled) {
    return shell(
      <div className="flex min-h-[60vh] items-center justify-center px-4 text-center">
        <p className="max-w-md text-sm text-ink-dim">CCTV isn&apos;t enabled for your team.</p>
      </div>
    );
  }

  const filtered = filterCctvLog(log, range, filter, now);
  const rangeLabel = LOG_RANGES.find((r) => r.key === range)?.label ?? 'All time';
  const kindLabel = filter === 'all' ? 'All kinds' : `${CCTV_LABEL[filter]} only`;
  const recent = log.filter((l): l is Extract<CctvLogEntry, { kind: 'event' }> => l.kind === 'event').slice(0, 5);
  const missedLoss = state.missedDays * CCTV_HIT.missedCheck;

  const runExport = async (kind: 'xlsx' | 'pdf') => {
    setExporting(kind);
    try {
      const mod = await import('@/lib/healthLogExport');
      const rows = cctvLogRows(filtered);
      const n = (k: string) => rows.filter((r) => r.kind === k).length;
      const plural = (c: number, w: string) => `${c} ${w}${c === 1 ? '' : 's'}`;
      const meta = {
        title: 'CCTV log',
        fileSlug: 'cctv-log',
        placeLabel: 'Camera',
        teamName: team?.name ?? 'INVICTUS',
        rangeLabel,
        kindLabel,
        healthNow: state.health,
        summary:
          `${plural(n('Camera down'), 'camera down')}, ${plural(n('Camera issue'), 'camera issue')}, ${plural(n('Restored'), 'restore')}, ` +
          `${plural(n('Daily check'), 'daily check')}, ${plural(n('Check missed'), 'missed check')} in this period. ` +
          `Scoring: camera down -${CCTV_HIT.down}%, camera issue -${CCTV_HIT.issue}%, missed daily check -${CCTV_HIT.missedCheck}%.`,
        alertKinds: ['Camera down', 'Check missed'],
        generatedAt: new Date(),
      };
      if (kind === 'xlsx') await mod.exportLogXlsx(rows, meta);
      else await mod.exportLogPdf(rows, meta);
    } catch (err) {
      console.error('CCTV export failed:', err);
    } finally {
      setExporting(null);
    }
  };

  return shell(
    <div className="mx-auto max-w-[1180px] px-9 py-[30px] max-md:px-4 max-md:py-5">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-semibold leading-tight text-ink max-md:text-[24px]">CCTV</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-ink-dim max-sm:text-[13px]">
            Log cameras going down, issues, restores and the daily check. Each report goes in the log and moves CCTV health.
          </p>
        </div>
        {canLog && (
          <button
            onClick={() => setForm({ type: state.checkedToday ? 'issue' : 'check' })}
            className="flex items-center gap-2 rounded-[10px] bg-ink px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            <Plus className="h-4 w-4" /> Log a change
          </button>
        )}
      </div>

      {loadError && <p className="mb-4 rounded-xl bg-danger-tint px-4 py-3 text-sm text-danger-deep">{loadError}</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="flex flex-col items-center gap-6 rounded-2xl bg-card px-6 pb-8 pt-6 max-md:px-4 max-sm:gap-4 max-sm:px-3 max-sm:pb-5 max-sm:pt-4 xl:justify-center">
          {!loaded && teamId ? (
            <div className="flex h-[480px] items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-ink-dim" />
            </div>
          ) : (
            <>
              <CctvArt
                health={state.health}
                downCount={state.downCount}
                issueCount={state.issueCount}
                checkedToday={!!state.checkedToday}
                missedDays={state.missedDays}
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
          <section className="rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[19px] font-semibold text-ink">Health</h2>
              <span className="text-xs text-ink-dim">Last 7 days</span>
            </div>
            <div className="mt-2">
              <Sparkline points={history} />
            </div>

            <div className="mt-3 space-y-2">
              {/* The daily check */}
              {state.checkedToday ? (
                <div className="flex items-center gap-3 rounded-xl bg-ok-tint px-4 py-3">
                  <ClipboardCheck className="h-5 w-5 shrink-0 text-ok-deep" />
                  <p className="text-sm text-ok-darker">
                    Today&apos;s check done at{' '}
                    {new Date(state.checkedToday.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} by {state.checkedToday.createdByName}.
                  </p>
                </div>
              ) : (
                <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${state.missedDays ? 'border-danger/30' : 'border-line'}`}>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${state.missedDays ? 'bg-danger-tint text-danger-deep' : TYPE_TINT.check}`}>
                    {state.missedDays ? <CalendarX className="h-4 w-4" /> : <ClipboardCheck className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium text-ink">
                      {state.missedDays
                        ? `${state.missedDays} day${state.missedDays === 1 ? '' : 's'} without a daily check`
                        : state.started
                          ? "Today's check isn't logged yet"
                          : 'No daily check logged yet'}
                    </p>
                    <p className="text-[13px] text-ink-dim">
                      {state.missedDays && state.missedFrom !== null
                        ? `Since ${dayLabel(state.missedFrom)}. Logging today's check gives it back.`
                        : 'Due by midnight.'}
                    </p>
                  </div>
                  {state.missedDays > 0 && <span className="shrink-0 text-sm font-semibold text-danger-deep">−{missedLoss}%</span>}
                  {canLog && (
                    <button
                      onClick={() => setForm({ type: 'check' })}
                      className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
                    >
                      Log check
                    </button>
                  )}
                </div>
              )}

              {/* Cameras with something open */}
              {state.cameras.length === 0 ? (
                <div className="flex items-center gap-3 rounded-xl bg-ok-tint px-4 py-3">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-ok-deep" />
                  <p className="text-sm text-ok-darker">Every camera is working.</p>
                </div>
              ) : (
                state.cameras.map((c) => {
                  const down = c.items.some((i) => i.type === 'down');
                  return (
                    <div key={c.key} className="flex items-center gap-3 rounded-xl border border-line px-4 py-3">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_TINT[down ? 'down' : 'issue']}`}>
                        {down ? <VideoOff className="h-4 w-4" /> : <Wrench className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[15px] font-medium text-ink">{c.camera}</p>
                        <p className="text-[13px] text-ink-dim">
                          {faultChips(c)} · since {stamp(c.items[0].at)}
                          <span className="font-semibold text-danger-deep sm:hidden"> · −{c.points}%</span>
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-danger-deep max-sm:hidden">−{c.points}%</span>
                      {canLog && (
                        <button
                          onClick={() => setForm({ type: 'restored', camera: c.key })}
                          className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
            <h2 className="text-[19px] font-semibold text-ink">Recent reports</h2>
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-dim">Nothing logged yet. Press a button on the desk to log the first one.</p>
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
            {(['xlsx', 'pdf'] as const).map((k) => (
              <button
                key={k}
                onClick={() => runExport(k)}
                disabled={!!exporting || filtered.length === 0}
                title={filtered.length === 0 ? 'Nothing in this view to export' : `Download ${rangeLabel.toLowerCase()} as ${k === 'xlsx' ? 'an Excel sheet' : 'a PDF'}`}
                className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                {exporting === k ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : k === 'xlsx' ? (
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
                {k === 'xlsx' ? 'Excel' : 'PDF'}
              </button>
            ))}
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
            {(['all', 'down', 'issue', 'restored', 'check'] as CctvTypeFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 text-[13px] font-medium transition-colors ${
                  filter === f ? 'bg-ink text-white' : 'bg-line-fill text-ink-muted hover:text-ink'
                }`}
              >
                {f === 'all' ? 'All' : CCTV_LABEL[f]}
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
                : `Nothing ${filter === 'all' ? '' : 'of that kind '}logged in the ${rangeLabel.toLowerCase()}.`}
          </p>
        ) : (
          <div className="-mx-[26px] -mb-[22px] mt-3 max-md:-mx-4">
            {filtered.slice(0, shown).map((l, i) => {
              const row = `flex items-start gap-3 px-[26px] py-3.5 max-md:px-4 ${i > 0 ? 'border-t border-line-row' : ''}`;
              if (l.kind === 'missed') {
                return (
                  <div key={`missed-${l.day}`} className={row}>
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-danger-tint text-danger-deep">
                      <CalendarX className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-ink">Daily check missed</p>
                      <p className="text-[13px] text-ink-dim">No check logged for {dayLabel(l.day)} · counted at midnight</p>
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
          initialCamera={form.camera}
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
