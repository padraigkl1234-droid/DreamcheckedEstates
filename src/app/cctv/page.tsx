'use client';

// CCTV — the cameras' "health", kept by the Ops controllers. Layout follows
// docs/design/cctv/Main.dc.html: a header with the two actions, a strip of
// four figures, the open faults beside today's check and the week's health,
// then the full activity log. Reports are made in a side panel
// (components/cctv/ReportDrawer).
//
// The rules are in lib/cctv: a camera offline or degraded counts once, at
// its worst, until it's restored; each day that ends without a daily check
// costs health until the next check is logged.
//
// Anyone on the team can see it; anyone but a viewer can log. Whoever logged
// something can edit it any time (with a kept history) and take it back for
// 15 minutes; a commander can do either at any time.

import React, { useEffect, useMemo, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { ClipboardCheck, Download, FileSpreadsheet, FileText, Loader2, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { db, storage } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/components/ProfileProvider';
import { EditHistory, stamp } from '@/components/healthLog';
import { HealthTrend } from '@/components/cctv/HealthTrend';
import { ReportDrawer, type DrawerMode, type ReportDraft } from '@/components/cctv/ReportDrawer';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { canEditEvent, describeChanges, type EditRecord } from '@/lib/healthEdits';
import { downscaleImage, IMAGE_CACHE_CONTROL } from '@/lib/imageResize';
import { featureEnabled, profileName } from '@/lib/teams';
import { BAND_LABEL, LOG_RANGES, canDeleteEvent, healthBand, type HealthBand, type LogRange } from '@/lib/firePanel';
import {
  CCTV_HIT,
  CCTV_LABEL,
  PRIORITY_LABEL,
  buildCctvLog,
  cameraKey,
  cctvHealthHistory,
  cctvLogRows,
  cctvPoints,
  cctvStateAt,
  dayIndex,
  dayLabel,
  dayStart,
  eventDetails,
  faultTypeLabel,
  filterCctvLog,
  formatSpan,
  type CctvEvent,
  type CctvEventType,
  type CctvLogEntry,
  type CctvPhoto,
  type CctvTypeFilter,
} from '@/lib/cctv';

const genId = () => `cctv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// ---- Small pieces -------------------------------------------------------------

type Tone = 'off' | 'deg' | 'ok' | 'chk';
const TONE: Record<Tone, string> = {
  off: 'bg-cv-off-bg text-cv-off-fg',
  deg: 'bg-cv-deg-bg text-cv-deg-fg',
  ok: 'bg-cv-ok-bg text-cv-ok-fg',
  chk: 'bg-cv-chk-bg text-cv-chk-fg',
};
const TYPE_TONE: Record<CctvEventType, Tone> = { down: 'off', issue: 'deg', restored: 'ok', check: 'chk' };
const BAND_TONE: Record<HealthBand, Tone> = { healthy: 'ok', attention: 'deg', poor: 'off', critical: 'off' };

function Tag({ tone, children, round }: { tone: Tone; children: React.ReactNode; round?: boolean }) {
  return (
    <span className={`inline-block whitespace-nowrap px-2 py-[3px] text-[12px] font-[600] leading-4 ${round ? 'rounded-full' : 'rounded-[6px]'} ${TONE[tone]}`}>{children}</span>
  );
}

const card = 'rounded-[12px] border border-cv-border bg-cv-surface';
const btnPrimary =
  'flex h-11 items-center justify-center gap-2 rounded-[8px] border border-cv-text bg-cv-text px-[18px] text-[14px] font-[500] text-white transition-opacity hover:opacity-90 disabled:opacity-50';
const btnSecondary =
  'flex h-11 items-center justify-center gap-2 rounded-[8px] border border-cv-control bg-cv-surface px-4 text-[14px] font-[500] text-cv-text transition-colors hover:border-cv-muted disabled:opacity-50';
const btnSmall =
  'flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-cv-control bg-cv-surface px-3 text-[13px] font-[500] text-cv-text transition-colors hover:border-cv-muted disabled:cursor-not-allowed disabled:opacity-50';
const th = 'px-3 py-2.5 text-left text-[12px] font-[500] text-cv-muted';
const srOnly = 'sr-only';

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

function HealthChange({ before, after }: { before: number; after: number }) {
  const d = after - before;
  return (
    <div className="whitespace-nowrap text-right font-mono text-[13px]">
      <span className="text-cv-muted">{before}% → </span>
      <span className="font-[600]">{after}%</span>
      <div className={`mt-0.5 text-[12px] ${d < 0 ? 'text-cv-off-fg' : d > 0 ? 'text-cv-ok-fg' : 'text-cv-muted'}`}>
        {d === 0 ? 'no change' : d > 0 ? `+${d}` : `−${-d}`}
      </div>
    </div>
  );
}

function Photos({ photos }: { photos?: CctvPhoto[] }) {
  if (!photos?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {photos.map((p) => (
        <a key={p.path} href={p.url} target="_blank" rel="noreferrer" className="block h-10 w-10 overflow-hidden rounded-[6px] border border-cv-border" title={p.name ?? 'Photo'}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt={p.name ?? 'Photo'} className="h-full w-full object-cover" loading="lazy" />
        </a>
      ))}
    </div>
  );
}

// ---- The page -----------------------------------------------------------------

const PERIODS: LogRange[] = ['7d', '30d', 'all'];
const CHIPS: { id: CctvTypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'down', label: 'Offline' },
  { id: 'issue', label: 'Degraded' },
  { id: 'restored', label: 'Restored' },
  { id: 'check', label: 'Daily check' },
];

interface DrawerState {
  mode: DrawerMode;
  status?: 'down' | 'issue' | 'restored';
  camera?: string;
  editing?: CctvEvent;
}

export default function CctvPage() {
  const { user } = useAuth();
  const { profile, team, isMaster, loading: profileLoading } = useProfile();
  const { toast } = useToast();
  const teamId = profile?.teamId ?? null;
  const pageEnabled = isMaster || featureEnabled(team?.features, 'cctv');
  const isCommander = isMaster || profile?.rank === 'commander';
  const canLog = !!user && (isMaster || profile?.rank !== 'viewer');
  const myName = profileName(profile) !== 'Unknown' ? profileName(profile) : user?.displayName || user?.email || 'Unknown';

  const [events, setEvents] = useState<CctvEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Missed checks land at midnight and "open for" keeps counting, so the page keeps its own clock.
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
        setUpdatedAt(Date.now());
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

  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  // Bumped on each open, so the drawer starts fresh every time.
  const [drawerKey, setDrawerKey] = useState(0);
  const openDrawer = (d: DrawerState) => {
    setDrawerKey((k) => k + 1);
    setDrawer(d);
  };
  const [filter, setFilter] = useState<CctvTypeFilter>('all');
  const [range, setRange] = useState<LogRange>('7d');
  const [shown, setShown] = useState(40);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const uploadPhotos = async (eventId: string, files: File[]): Promise<CctvPhoto[]> => {
    const out: CctvPhoto[] = [];
    for (const file of files) {
      const path = `cctv/${teamId}/${eventId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
      const r = storageRef(storage, path);
      await uploadBytes(r, await downscaleImage(file), { cacheControl: IMAGE_CACHE_CONTROL });
      out.push({ url: await getDownloadURL(r), path, name: file.name });
    }
    return out;
  };

  /** The report's optional details, leaving out anything empty. */
  const details = (d: ReportDraft, photos: CctvPhoto[]): Partial<CctvEvent> => ({
    ...(d.note ? { note: d.note } : {}),
    ...(d.faultTypes.length ? { faultTypes: d.faultTypes } : {}),
    ...(d.priority !== 'normal' ? { priority: d.priority } : {}),
    ...(d.contractorNotified ? { contractorNotified: true } : {}),
    ...(d.contractorName ? { contractorName: d.contractorName } : {}),
    ...(d.jobReference ? { jobReference: d.jobReference } : {}),
    ...(photos.length ? { photos } : {}),
    ...(d.checkResult ? { checkResult: d.checkResult } : {}),
  });

  const save = async (d: ReportDraft) => {
    if (!user || !teamId) throw new Error('Not signed in to a team');
    const id = genId();
    const photos = await uploadPhotos(id, d.newFiles);
    const target = d.type === 'restored' ? state.cameras.find((c) => d.restores?.includes(c.items[0].id)) : undefined;
    // A report on a camera that's already open keeps that camera's spelling, so it stays one fault.
    const existing = state.cameras.find((c) => c.key === cameraKey(d.camera));
    const cameraName = existing?.camera ?? d.camera;
    const event: CctvEvent = {
      id,
      teamId,
      type: d.type,
      at: d.at,
      points: cctvPoints({ type: d.type }),
      ...(d.type === 'restored' ? { camera: target?.camera ?? d.camera, restores: d.restores ?? [] } : d.type !== 'check' ? { camera: cameraName } : {}),
      ...details(d, photos),
      createdAt: Date.now(),
      createdBy: user.uid,
      createdByName: myName,
    };
    await setDoc(doc(db, 'cctvEvents', id), event);
    setDrawer(null);
    toast({
      title: d.type === 'check' ? 'Daily check logged' : d.type === 'restored' ? `${event.camera} restored` : `${CCTV_LABEL[d.type]} reported`,
      description: d.type === 'down' || d.type === 'issue' ? event.camera : `Health is now ${cctvStateAt([...events, event], Math.max(Date.now(), d.at)).health}%.`,
    });
  };

  // An edit rewrites the report in place but appends what changed to its
  // history, so the log keeps a true record of what was first filed.
  const saveEdit = async (original: CctvEvent, d: ReportDraft) => {
    if (!user) throw new Error('Not signed in');
    const cameraEditable = original.type === 'down' || original.type === 'issue';
    const photos = [...d.keptPhotos, ...(await uploadPhotos(original.id, d.newFiles))];
    const list = (ids?: string[]) => (ids ?? []).map(faultTypeLabel).join(', ');
    const yesNo = (b?: boolean) => (b ? 'Yes' : 'No');
    const photoCount = (p?: CctvPhoto[]) => `${p?.length ?? 0}`;
    const result = (r?: string) => (r === 'issues' ? 'Issues found' : r === 'ok' ? 'All cameras recording' : '');
    const changes = describeChanges([
      { label: 'Status', before: CCTV_LABEL[original.type], after: CCTV_LABEL[d.type] },
      ...(cameraEditable ? [{ label: 'Camera', before: original.camera, after: d.camera }] : []),
      { label: 'Time', before: stamp(original.at), after: stamp(d.at) },
      { label: "What's wrong", before: list(original.faultTypes), after: list(d.faultTypes) },
      { label: 'Priority', before: PRIORITY_LABEL[original.priority ?? 'normal'], after: PRIORITY_LABEL[d.priority] },
      ...(original.type !== 'check'
        ? [
            { label: 'Contractor notified', before: yesNo(original.contractorNotified), after: yesNo(d.contractorNotified) },
            { label: 'Contractor', before: original.contractorName, after: d.contractorName },
            { label: 'Job reference', before: original.jobReference, after: d.jobReference },
            { label: 'Photos', before: photoCount(original.photos), after: photoCount(photos) },
          ]
        : [{ label: 'Result', before: result(original.checkResult), after: result(d.checkResult) }]),
      { label: 'Notes', before: original.note, after: d.note, quoted: true },
    ]);
    // Same photos in a different order isn't a change worth recording, but a swap is.
    const photosSwapped = photos.map((p) => p.path).join() !== (original.photos ?? []).map((p) => p.path).join();
    if (!changes.length && photosSwapped) changes.push('Photos changed');
    if (!changes.length) {
      setDrawer(null);
      return;
    }
    const edit: EditRecord = { at: Date.now(), by: user.uid, byName: myName, changes };
    const { note: _n, faultTypes: _f, priority: _p, contractorNotified: _cn, contractorName: _c, jobReference: _j, photos: _ph, checkResult: _r, ...rest } = original;
    const updated: CctvEvent = {
      ...rest,
      type: d.type,
      at: d.at,
      points: cctvPoints({ type: d.type }),
      ...(cameraEditable && d.camera ? { camera: d.camera } : {}),
      ...details(d, photos),
      edits: [...(original.edits ?? []), edit],
    };
    await setDoc(doc(db, 'cctvEvents', original.id), updated);
    setDrawer(null);
    toast({ title: 'Changes saved', description: changes.length === 1 ? changes[0] : `${changes.length} changes, kept in the report's history.` });
  };

  const remove = async (e: CctvEvent) => {
    if (confirmDelete !== e.id) {
      setConfirmDelete(e.id);
      return;
    }
    setConfirmDelete(null);
    try {
      await deleteDoc(doc(db, 'cctvEvents', e.id));
      toast({ title: 'Report removed' });
    } catch (err) {
      console.error('Could not remove CCTV report:', err);
      toast({ title: 'Could not remove that report', variant: 'destructive' });
    }
  };

  const shell = (body: React.ReactNode) => <main className="min-h-[calc(100vh-var(--chrome-h))] bg-cv-bg font-sans text-cv-text">{body}</main>;

  if (!profileLoading && !pageEnabled) {
    return shell(
      <div className="flex min-h-[60vh] items-center justify-center px-4 text-center">
        <p className="max-w-md text-sm text-cv-muted">CCTV isn&apos;t enabled for your team.</p>
      </div>
    );
  }

  // ---- Derived figures ----
  const inPeriod = filterCctvLog(log, range, 'all', now);
  const filtered = filter === 'all' ? inPeriod : filterCctvLog(inPeriod, 'all', filter, now);
  const chipCount = (id: CctvTypeFilter) => (id === 'all' ? inPeriod.length : filterCctvLog(inPeriod, 'all', id, now).length);
  const rangeLabel = LOG_RANGES.find((r) => r.key === range)?.label ?? 'All time';

  const weekAgo = history[0]?.health ?? state.health;
  const weekMove = state.health - weekAgo;
  const offline = state.cameras.filter((c) => c.status === 'down');
  const degraded = state.cameras.filter((c) => c.status === 'issue');
  const mainDegradedType = (() => {
    if (degraded.length === 1) return degraded[0].camera;
    const counts = new Map<string, number>();
    degraded.forEach((c) => c.faultTypes.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1)));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return top ? `Mostly ${faultTypeLabel(top[0]).toLowerCase()}` : `${degraded.length} cameras`;
  })();
  const leftToday = dayStart(dayIndex(now) + 1) - now;
  const lastCheck = [...events].filter((e) => e.type === 'check' && e.at <= now).sort((a, b) => b.at - a.at)[0];
  const missedLoss = state.missedDays * CCTV_HIT.missedCheck;

  const runExport = async (kind: 'xlsx' | 'pdf') => {
    setExporting(kind);
    try {
      const mod = await import('@/lib/healthLogExport');
      const rows = cctvLogRows(filtered);
      const n = (k: string) => rows.filter((r) => r.kind === k).length;
      const plural = (c: number, w: string) => `${c} ${w}${c === 1 ? '' : 's'}`;
      await mod[kind === 'xlsx' ? 'exportLogXlsx' : 'exportLogPdf'](rows, {
        title: 'CCTV activity log',
        fileSlug: 'cctv-log',
        placeLabel: 'Camera',
        teamName: team?.name ?? 'INVICTUS',
        rangeLabel,
        kindLabel: filter === 'all' ? 'All kinds' : `${CHIPS.find((c) => c.id === filter)?.label} only`,
        healthNow: state.health,
        summary:
          `${plural(n('Offline'), 'offline report')}, ${plural(n('Degraded'), 'degraded report')}, ${plural(n('Restored'), 'restore')}, ` +
          `${plural(n('Daily check'), 'daily check')}, ${plural(n('Check missed'), 'missed check')} in this period. ` +
          `Scoring: each camera counts once at its worst - offline -${CCTV_HIT.down}%, degraded -${CCTV_HIT.issue}% - until restored; missed daily check -${CCTV_HIT.missedCheck}%.`,
        alertKinds: ['Offline', 'Check missed'],
        generatedAt: new Date(),
      });
    } catch (err) {
      console.error('CCTV export failed:', err);
      toast({ title: 'Export failed', variant: 'destructive' });
    } finally {
      setExporting(null);
    }
  };

  return shell(
    <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-6 pb-16 pt-10 max-sm:px-4 max-sm:pt-6">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] font-[500] text-cv-muted">
            <span>Estates</span>
            <span aria-hidden>/</span>
            <span>Security</span>
          </nav>
          <h1 className="m-0 text-[30px] font-[600] leading-9 tracking-[-0.02em]">CCTV</h1>
          <div className="flex items-center gap-2 text-[13px] text-cv-muted">
            <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${loadError ? 'bg-cv-off-dot' : 'bg-cv-ok-dot'}`} />
            {loadError ? (
              <span>Not connected</span>
            ) : (
              <span>
                Live status · updated <span className="font-mono">{updatedAt ? hhmm(updatedAt) : '--:--'}</span>
              </span>
            )}
          </div>
        </div>
        {canLog && (
          <div className="flex flex-wrap gap-2.5">
            <button onClick={() => openDrawer({ mode: 'check' })} className={btnSecondary}>
              <ClipboardCheck className="h-4 w-4" aria-hidden /> Log daily check
            </button>
            <button onClick={() => openDrawer({ mode: 'fault' })} className={btnPrimary}>
              <Plus className="h-4 w-4" aria-hidden /> Report fault
            </button>
          </div>
        )}
      </header>

      {loadError && <p className="rounded-[12px] bg-cv-off-bg px-4 py-3 text-sm text-cv-off-fg">{loadError}</p>}

      {!loaded && teamId ? (
        <div className="flex h-[420px] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-cv-muted" />
        </div>
      ) : (
        <>
          {/* KPI strip */}
          <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 max-sm:grid-cols-2">
            <div className={`${card} flex flex-col gap-2.5 px-5 py-[18px] max-sm:col-span-2`}>
              <div className="text-[13px] font-[500] text-cv-muted">System health</div>
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-[32px] font-[600] leading-9 tracking-[-0.02em]">{state.health}%</span>
                <Tag tone={BAND_TONE[band]} round>
                  {BAND_LABEL[band]}
                </Tag>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-cv-divider" role="progressbar" aria-valuenow={state.health} aria-valuemin={0} aria-valuemax={100} aria-label="System health">
                <div className="h-full rounded-full bg-cv-text transition-[width]" style={{ width: `${state.health}%` }} />
              </div>
              <div className="text-[12px] text-cv-muted">
                {weekMove === 0 ? 'No change this week' : `${weekMove < 0 ? 'Down' : 'Up'} ${Math.abs(weekMove)} pts this week`}
              </div>
            </div>

            <div className={`${card} flex flex-col gap-2.5 px-5 py-[18px]`}>
              <div className="flex items-center gap-2 text-[13px] font-[500] text-cv-muted">
                <span aria-hidden className="h-2 w-2 rounded-[2px] bg-cv-off-dot" />
                Offline
              </div>
              <div className="font-mono text-[32px] font-[600] leading-9">{state.downCount}</div>
              <div className="text-[12px] text-cv-muted">
                {offline.length ? (
                  <>
                    Longest open <span className="font-mono text-cv-text">{formatSpan(now - offline[0].since)}</span>
                  </>
                ) : (
                  'None open'
                )}
              </div>
            </div>

            <div className={`${card} flex flex-col gap-2.5 px-5 py-[18px]`}>
              <div className="flex items-center gap-2 text-[13px] font-[500] text-cv-muted">
                <span aria-hidden className="h-2 w-2 rounded-[2px] bg-cv-deg-dot" />
                Degraded
              </div>
              <div className="font-mono text-[32px] font-[600] leading-9">{state.issueCount}</div>
              <div className="truncate text-[12px] text-cv-muted">{degraded.length ? mainDegradedType : 'None open'}</div>
            </div>

            <div className={`${card} flex flex-col gap-2.5 px-5 py-[18px] max-sm:col-span-2`}>
              <div className="text-[13px] font-[500] text-cv-muted">Daily check</div>
              <div className={`text-[32px] font-[600] leading-9 tracking-[-0.02em] ${state.checkedToday ? 'text-cv-ok-fg' : 'text-cv-deg-fg'}`}>
                {state.checkedToday ? 'Done' : 'Due'}
              </div>
              <div className="text-[12px] text-cv-muted">
                {state.checkedToday ? (
                  <>
                    Logged <span className="font-mono text-cv-text">{hhmm(state.checkedToday.at)}</span> by {state.checkedToday.createdByName}
                  </>
                ) : (
                  <>
                    Not logged · <span className="font-mono text-cv-text">{formatSpan(leftToday)}</span> left
                    {state.missedDays > 0 && (
                      <span className="text-cv-off-fg">
                        {' '}
                        · {state.missedDays} day{state.missedDays === 1 ? '' : 's'} missed <span className="font-mono">−{missedLoss}</span>
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Open faults + side column */}
          <div className="flex flex-wrap items-start gap-6">
            <section aria-labelledby="open-h" className={`${card} min-w-0 flex-[999_1_600px] overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cv-divider px-5 py-[18px]">
                <div className="flex items-center gap-2.5">
                  <h2 id="open-h" className="m-0 text-[16px] font-[600]">
                    Open faults
                  </h2>
                  <span className="rounded-full bg-cv-pill px-2 py-0.5 font-mono text-[12px] font-[600]">{state.cameras.length}</span>
                </div>
                <div className="text-[13px] text-cv-muted">Sorted by time open</div>
              </div>
              {state.cameras.length === 0 ? (
                <p className="px-5 py-10 text-center text-[14px] text-cv-muted">No open faults. All cameras recording.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-[14px]">
                    <thead>
                      <tr>
                        <th className={`${th} pl-5`}>Camera</th>
                        <th className={th}>Status</th>
                        <th className={th}>Open for</th>
                        <th className={th}>Latest note</th>
                        <th className={`${th} text-right`}>Impact</th>
                        <th className={`${th} relative pr-5`}>
                          <span className={srOnly}>Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.cameras.map((c) => {
                        const tone: Tone = c.status === 'down' ? 'off' : 'deg';
                        const latest = c.items[c.items.length - 1];
                        const contractor = [...c.items].reverse().find((i) => i.contractorNotified || i.contractorName || i.jobReference);
                        return (
                          <tr key={c.key} className="border-t border-cv-divider align-top">
                            <td className="py-4 pl-5 pr-3">
                              <div className="font-[600]">{c.camera}</div>
                              {c.repeat && (
                                <div className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-[600] text-cv-deg-fg">
                                  <RotateCcw className="h-3 w-3" strokeWidth={2.4} aria-hidden /> Repeat fault after repair
                                </div>
                              )}
                              {c.priority !== 'normal' && (
                                <div className={`mt-1.5 text-[12px] font-[600] ${c.priority === 'urgent' ? 'text-cv-off-fg' : 'text-cv-deg-fg'}`}>{PRIORITY_LABEL[c.priority]}</div>
                              )}
                            </td>
                            <td className="px-3 py-4">
                              <Tag tone={tone}>{CCTV_LABEL[c.status]}</Tag>
                            </td>
                            <td className="whitespace-nowrap px-3 py-4">
                              <div className="font-mono font-[500]">{formatSpan(now - c.since)}</div>
                              <div className="mt-0.5 text-[12px] text-cv-muted">{stamp(c.since)}</div>
                            </td>
                            <td className="max-w-[260px] px-3 py-4 text-cv-text-2">
                              {c.latestNote ?? (c.faultTypes.length ? c.faultTypes.map(faultTypeLabel).join(', ') : <span className="text-cv-muted">—</span>)}
                              {c.latestNote && c.faultTypes.length > 0 && <div className="mt-1 text-[12px] text-cv-muted">{c.faultTypes.map(faultTypeLabel).join(', ')}</div>}
                              {contractor && (
                                <div className="mt-1 text-[12px] text-cv-muted">
                                  {contractor.contractorNotified ? 'Contractor notified' : 'Contractor'}
                                  {contractor.contractorName ? ` · ${contractor.contractorName}` : ''}
                                  {contractor.jobReference && (
                                    <>
                                      {' · '}
                                      <span className="font-mono">{contractor.jobReference}</span>
                                    </>
                                  )}
                                </div>
                              )}
                              {c.items.length > 1 && <div className="mt-1 text-[12px] text-cv-muted">{c.items.length} reports · latest {hhmm(latest.at)}</div>}
                            </td>
                            <td className={`px-3 py-4 text-right font-mono font-[500] ${tone === 'off' ? 'text-cv-off-fg' : 'text-cv-deg-fg'}`}>−{c.points}</td>
                            <td className="py-3 pl-3 pr-5 text-right">
                              {canLog && (
                                <button onClick={() => openDrawer({ mode: 'fault', status: 'restored', camera: c.camera })} className={`${btnSmall} ml-auto`}>
                                  Mark restored
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-6">
              <section aria-labelledby="check-h" className={`${card} flex flex-col gap-3.5 p-5`}>
                <div className="flex items-center justify-between gap-3">
                  <h2 id="check-h" className="m-0 text-[16px] font-[600]">
                    Today&rsquo;s check
                  </h2>
                  {state.checkedToday ? <Tag tone="ok">Done</Tag> : <Tag tone="deg">Not logged</Tag>}
                </div>
                <p className="m-0 text-[14px] leading-5 text-cv-text-2">
                  {state.checkedToday ? (
                    <>
                      Logged at <span className="font-mono text-cv-text">{hhmm(state.checkedToday.at)}</span> by {state.checkedToday.createdByName}
                      {state.checkedToday.checkResult === 'issues' ? ', with issues found.' : '.'}
                    </>
                  ) : (
                    <>
                      Walk the monitors and confirm every camera is recording. Due by <span className="font-mono text-cv-text">23:59</span>.
                    </>
                  )}
                </p>
                {!state.checkedToday && state.missedDays > 0 && state.missedFrom !== null && (
                  <p className="m-0 text-[13px] leading-5 text-cv-off-fg">
                    {state.missedDays} day{state.missedDays === 1 ? '' : 's'} missed since {dayLabel(state.missedFrom)} (<span className="font-mono">−{missedLoss}</span>). Logging today&rsquo;s check gives it back.
                  </p>
                )}
                {canLog &&
                  (state.checkedToday ? (
                    <button onClick={() => openDrawer({ mode: 'check' })} className={btnSecondary}>
                      Log another check
                    </button>
                  ) : (
                    <button onClick={() => openDrawer({ mode: 'check' })} className={btnPrimary}>
                      Start daily check
                    </button>
                  ))}
                <div className="border-t border-cv-divider pt-3 text-[12px] leading-[18px] text-cv-muted">
                  {lastCheck ? (
                    <>
                      Last check <span className="font-mono text-cv-text">{stamp(lastCheck.at)}</span> · {lastCheck.createdByName}
                      {lastCheck.note && (
                        <>
                          <br />“{lastCheck.note}”
                        </>
                      )}
                    </>
                  ) : (
                    'No check logged yet.'
                  )}
                </div>
              </section>

              <section aria-labelledby="trend-h" className={`${card} flex flex-col gap-3 p-5`}>
                <div className="flex items-center justify-between gap-3">
                  <h2 id="trend-h" className="m-0 text-[16px] font-[600]">
                    Health, last 7 days
                  </h2>
                  <span className="font-mono text-[12px] text-cv-muted">
                    {weekAgo} → {state.health}
                  </span>
                </div>
                <HealthTrend points={history} />
              </section>
            </div>
          </div>

          {/* Activity log */}
          <section aria-labelledby="log-h" className={`${card} overflow-hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cv-divider px-5 py-[18px]">
              <h2 id="log-h" className="m-0 text-[16px] font-[600]">
                Activity log
              </h2>
              <div className="flex flex-wrap gap-2">
                <label className="flex h-9 items-center gap-1.5 rounded-[8px] border border-cv-control bg-cv-surface px-2.5 text-[13px] text-cv-muted">
                  Period
                  <select
                    value={range}
                    onChange={(e) => {
                      setRange(e.target.value as LogRange);
                      setShown(40);
                    }}
                    className="cursor-pointer border-0 bg-transparent font-[500] text-cv-text outline-none"
                  >
                    {PERIODS.map((p) => (
                      <option key={p} value={p}>
                        {LOG_RANGES.find((r) => r.key === p)?.label}
                      </option>
                    ))}
                  </select>
                </label>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className={btnSmall} disabled={!!exporting || filtered.length === 0} title={filtered.length === 0 ? 'Nothing in this view to export' : undefined}>
                      {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Download className="h-3.5 w-3.5" aria-hidden />}
                      Export
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => runExport('xlsx')} className="cursor-pointer gap-2">
                      <FileSpreadsheet className="h-4 w-4" /> Excel (.xlsx)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => runExport('pdf')} className="cursor-pointer gap-2">
                      <FileText className="h-4 w-4" /> PDF
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <div role="group" aria-label="Filter log" className="flex flex-wrap gap-2 border-b border-cv-divider px-5 py-3.5">
              {CHIPS.map((c) => {
                const on = filter === c.id;
                return (
                  <button
                    key={c.id}
                    aria-pressed={on}
                    onClick={() => {
                      setFilter(c.id);
                      setShown(40);
                    }}
                    className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-[500] transition-colors ${
                      on ? 'border border-cv-text bg-cv-text text-white' : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
                    }`}
                  >
                    {c.label} <span className="font-mono opacity-70">{chipCount(c.id)}</span>
                  </button>
                );
              })}
            </div>

            {filtered.length === 0 ? (
              <p className="px-5 py-10 text-center text-[14px] text-cv-muted">
                {log.length === 0 ? 'Nothing logged yet.' : 'No entries of this type in the selected period.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-[14px]">
                  <thead>
                    <tr>
                      <th className={`${th} w-[130px] pl-5`}>Time</th>
                      <th className={`${th} w-[120px]`}>Type</th>
                      <th className={th}>Camera &amp; note</th>
                      <th className={`${th} w-[140px]`}>Logged by</th>
                      <th className={`${th} w-[130px] text-right`}>Health</th>
                      <th className={`${th} relative w-[96px] pr-5`}>
                        <span className={srOnly}>Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, shown).map((l) => (
                      <LogRow
                        key={l.kind === 'missed' ? `missed-${l.day}` : l.event.id}
                        entry={l}
                        canEdit={l.kind === 'event' && canEditEvent(l.event, user?.uid, isCommander, canLog)}
                        canDelete={l.kind === 'event' && canDeleteEvent(l.event, user?.uid, isCommander, now)}
                        confirming={l.kind === 'event' && confirmDelete === l.event.id}
                        onEdit={(e) => openDrawer({ mode: e.type === 'check' ? 'check' : 'fault', editing: e })}
                        onDelete={remove}
                        onLeaveDelete={(id) => setConfirmDelete((c) => (c === id ? null : c))}
                        isCommander={isCommander}
                      />
                    ))}
                  </tbody>
                </table>
                {filtered.length > shown && (
                  <div className="border-t border-cv-divider px-5 py-3 text-center">
                    <button onClick={() => setShown((s) => s + 40)} className="text-[14px] font-[500] text-cv-text hover:underline">
                      Show older
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {drawer && (
        <ReportDrawer
          key={drawerKey}
          open
          mode={drawer.mode}
          editing={drawer.editing}
          initialStatus={drawer.status}
          initialCamera={drawer.camera}
          events={events}
          now={Date.now()}
          onClose={() => setDrawer(null)}
          onSave={(d) => (drawer.editing ? saveEdit(drawer.editing, d) : save(d))}
        />
      )}
    </div>
  );
}

function LogRow({
  entry: l,
  canEdit,
  canDelete,
  confirming,
  onEdit,
  onDelete,
  onLeaveDelete,
  isCommander,
}: {
  entry: CctvLogEntry;
  canEdit: boolean;
  canDelete: boolean;
  confirming: boolean;
  onEdit: (e: CctvEvent) => void;
  onDelete: (e: CctvEvent) => void;
  onLeaveDelete: (id: string) => void;
  isCommander: boolean;
}) {
  const cell = 'px-3 py-3.5';
  if (l.kind === 'missed') {
    return (
      <tr className="border-t border-cv-divider align-top">
        <td className={`${cell} whitespace-nowrap pl-5`}>
          <div className="font-mono font-[500]">{hhmm(l.at)}</div>
          <div className="mt-0.5 text-[12px] text-cv-muted">{shortDate(l.at)}</div>
        </td>
        <td className={cell}>
          <Tag tone="off">Check missed</Tag>
        </td>
        <td className={cell}>
          <div className="font-[600]">All cameras</div>
          <div className="mt-0.5 text-cv-text-2">No daily check logged for {dayLabel(l.day)}.</div>
        </td>
        <td className={`${cell} text-cv-muted`}>Automatic</td>
        <td className={cell}>
          <HealthChange before={l.before} after={l.after} />
        </td>
        <td className="py-2.5 pl-3 pr-5" />
      </tr>
    );
  }
  const e = l.event;
  const meta = eventDetails(e).filter((d) => !/^\d+ photos?$/.test(d));
  const late = e.createdAt - e.at > 10 * 60_000;
  const name = e.type === 'check' ? 'All cameras' : e.camera || 'Unnamed camera';
  return (
    <tr className="border-t border-cv-divider align-top">
      <td className={`${cell} whitespace-nowrap pl-5`}>
        <div className="font-mono font-[500]">{hhmm(e.at)}</div>
        <div className="mt-0.5 text-[12px] text-cv-muted">{shortDate(e.at)}</div>
      </td>
      <td className={cell}>
        <Tag tone={TYPE_TONE[e.type]}>{CCTV_LABEL[e.type]}</Tag>
      </td>
      <td className={cell}>
        <div className="font-[600]">{name}</div>
        {meta.length > 0 && <div className="mt-0.5 text-[12px] text-cv-muted">{meta.join(' · ')}</div>}
        {e.note && <div className="mt-0.5 whitespace-pre-wrap text-cv-text-2">{e.note}</div>}
        <Photos photos={e.photos} />
        <EditHistory edits={e.edits} />
      </td>
      <td className={`${cell} text-cv-text-2`}>
        {e.createdByName}
        {late && <div className="mt-0.5 text-[12px] text-cv-muted">logged {stamp(e.createdAt)}</div>}
      </td>
      <td className={cell}>
        <HealthChange before={l.before} after={l.after} />
      </td>
      <td className="whitespace-nowrap py-2.5 pl-3 pr-5 text-right">
        {canEdit && (
          <button
            onClick={() => onEdit(e)}
            aria-label="Edit entry"
            title="Edit entry"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-cv-muted transition-colors hover:bg-cv-text/[0.05] hover:text-cv-text"
          >
            <Pencil className="h-4 w-4" />
          </button>
        )}
        {canDelete && (
          <button
            onClick={() => onDelete(e)}
            onMouseLeave={() => onLeaveDelete(e.id)}
            aria-label={confirming ? 'Confirm: remove entry' : 'Remove entry'}
            title={confirming ? 'Click again to remove' : isCommander ? 'Remove entry' : 'Take this back (for 15 minutes after logging)'}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-[8px] transition-colors ${
              confirming ? 'bg-cv-off-fg text-white' : 'text-cv-muted hover:bg-cv-off-bg hover:text-cv-off-fg'
            }`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </td>
    </tr>
  );
}
