'use client';

// CCTV — the cameras' "health", kept by the Ops controllers. Layout follows
// docs/design/cctv/Main.dc.html and is built from the components it shares
// with the Fire Panel page (components/health): a header with the two
// actions, a strip of four figures, the open faults beside today's check and
// the week's health, then the activity log. Reports are made in a side panel
// (components/cctv/ReportDrawer).
//
// The rules are in lib/cctv: a camera offline or degraded counts once, at
// its worst, until it's restored; each day that ends without a daily check
// costs health until the next check is logged.
//
// Anyone on the team can see it; anyone but a viewer can log. Whoever logged
// something can edit it any time (with a kept history) and take it back for
// 15 minutes; a commander can do either at any time.

import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { ClipboardCheck, Loader2, Plus, RotateCcw } from 'lucide-react';
import { db, storage } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/components/ProfileProvider';
import { stamp } from '@/components/healthLog';
import { HealthTrendChart } from '@/components/health/HealthTrendChart';
import { ActivityLog, type ActivityRow } from '@/components/health/ActivityLog';
import { useHealthLog } from '@/components/health/useHealthLog';
import {
  CheckCard,
  HealthBarLine,
  ItemsCard,
  ItemsTable,
  KpiStrip,
  KpiTile,
  LiveLine,
  PageBody,
  PageHeader,
  PageShell,
  SideCard,
  StatusTag,
  TwoColumns,
  BAND_TONE,
  btnPrimary,
  btnSecondary,
  btnSmall,
  formatSpan,
  hhmm,
  th,
  weekMoveText,
  type Tone,
} from '@/components/health/kit';
import { ReportDrawer, type DrawerMode, type ReportDraft } from '@/components/cctv/ReportDrawer';
import { useToast } from '@/hooks/use-toast';
import { canEditEvent, describeChanges, type EditRecord } from '@/lib/healthEdits';
import { downscaleImage, IMAGE_CACHE_CONTROL } from '@/lib/imageResize';
import { featureEnabled, profileName } from '@/lib/teams';
import { BAND_LABEL, LOG_RANGES, canDeleteEvent, healthBand, type LogRange } from '@/lib/firePanel';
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
  type CctvEvent,
  type CctvEventType,
  type CctvLogEntry,
  type CctvPhoto,
  type CctvTypeFilter,
} from '@/lib/cctv';

const genId = () => `cctv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const TYPE_TONE: Record<CctvEventType, Tone> = { down: 'off', issue: 'deg', restored: 'ok', check: 'chk' };

const CHIPS: { id: CctvTypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'down', label: 'Offline' },
  { id: 'issue', label: 'Degraded' },
  { id: 'restored', label: 'Restored' },
  { id: 'check', label: 'Daily check' },
];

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

  const { events, loaded, updatedAt, loadError, now } = useHealthLog<CctvEvent>('cctvEvents', teamId, 'CCTV log');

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
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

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
    // A swapped photo is a change even when the count stays the same.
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
    try {
      await deleteDoc(doc(db, 'cctvEvents', e.id));
      toast({ title: 'Report removed' });
    } catch (err) {
      console.error('Could not remove CCTV report:', err);
      toast({ title: 'Could not remove that report', variant: 'destructive' });
    }
  };

  if (!profileLoading && !pageEnabled) {
    return (
      <PageShell>
        <div className="flex min-h-[60vh] items-center justify-center px-4 text-center">
          <p className="max-w-md text-sm text-cv-muted">CCTV isn&apos;t enabled for your team.</p>
        </div>
      </PageShell>
    );
  }

  // ---- Derived figures ----
  const inPeriod = filterCctvLog(log, range, 'all', now);
  const filtered = filter === 'all' ? inPeriod : filterCctvLog(inPeriod, 'all', filter, now);
  const rangeLabel = LOG_RANGES.find((r) => r.key === range)?.label ?? 'All time';

  const weekAgo = history[0]?.health ?? state.health;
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

  const toRow = (l: CctvLogEntry): ActivityRow => {
    if (l.kind === 'missed') {
      return {
        key: `missed-${l.day}`,
        at: l.at,
        tone: 'off',
        typeLabel: 'Check missed',
        place: 'All cameras',
        note: `No daily check logged for ${dayLabel(l.day)}.`,
        by: 'Automatic',
        before: l.before,
        after: l.after,
      };
    }
    const e = l.event;
    const meta = eventDetails(e).filter((d) => !/^\d+ photos?$/.test(d));
    return {
      key: e.id,
      at: e.at,
      tone: TYPE_TONE[e.type],
      typeLabel: CCTV_LABEL[e.type],
      place: e.type === 'check' ? 'All cameras' : e.camera || 'Unnamed camera',
      meta: meta.join(' · ') || undefined,
      note: e.note,
      extra: <Photos photos={e.photos} />,
      edits: e.edits,
      by: e.createdByName,
      loggedAt: e.createdAt - e.at > 10 * 60_000 ? e.createdAt : undefined,
      before: l.before,
      after: l.after,
      onEdit: canEditEvent(e, user?.uid, isCommander, canLog) ? () => openDrawer({ mode: e.type === 'check' ? 'check' : 'fault', editing: e }) : undefined,
      onDelete: canDeleteEvent(e, user?.uid, isCommander, now) ? () => remove(e) : undefined,
      deleteTitle: isCommander ? 'Remove entry' : 'Take this back (for 15 minutes after logging)',
    };
  };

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

  return (
    <PageShell>
      <PageBody>
        <PageHeader
          crumbs={['Estates', 'Security']}
          title="CCTV"
          status={<LiveLine updatedAt={updatedAt} error={!!loadError} />}
          actions={
            canLog && (
              <>
                <button onClick={() => openDrawer({ mode: 'check' })} className={btnSecondary}>
                  <ClipboardCheck className="h-4 w-4" aria-hidden /> Log daily check
                </button>
                <button onClick={() => openDrawer({ mode: 'fault' })} className={btnPrimary}>
                  <Plus className="h-4 w-4" aria-hidden /> Report fault
                </button>
              </>
            )
          }
        />

        {loadError && <p className="rounded-[12px] bg-cv-off-bg px-4 py-3 text-sm text-cv-off-fg">{loadError}</p>}

        {!loaded && teamId ? (
          <div className="flex h-[420px] items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-cv-muted" />
          </div>
        ) : (
          <>
            <KpiStrip label="Summary">
              <KpiTile
                wide
                label="System health"
                value={`${state.health}%`}
                badge={
                  <StatusTag tone={BAND_TONE[band]} round>
                    {BAND_LABEL[band]}
                  </StatusTag>
                }
                extra={<HealthBarLine health={state.health} />}
                foot={weekMoveText(state.health - weekAgo)}
              />
              <KpiTile
                label="Offline"
                dot="off"
                value={state.downCount}
                foot={
                  offline.length ? (
                    <>
                      Longest open <span className="font-mono text-cv-text">{formatSpan(now - offline[0].since)}</span>
                    </>
                  ) : (
                    'None open'
                  )
                }
              />
              <KpiTile label="Degraded" dot="deg" value={state.issueCount} foot={<span className="block truncate">{degraded.length ? mainDegradedType : 'None open'}</span>} />
              <KpiTile
                wide
                label="Daily check"
                mono={false}
                value={state.checkedToday ? 'Done' : 'Due'}
                valueClass={state.checkedToday ? 'text-cv-ok-fg' : 'text-cv-deg-fg'}
                foot={
                  state.checkedToday ? (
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
                  )
                }
              />
            </KpiStrip>

            <TwoColumns
              left={
                <ItemsCard
                  id="open-h"
                  title="Open faults"
                  count={state.cameras.length}
                  aside="Sorted by time open"
                  empty={state.cameras.length === 0 ? 'No open faults. All cameras recording.' : null}
                >
                  <ItemsTable
                    minWidth={720}
                    head={
                      <>
                        <th className={`${th} pl-5`}>Camera</th>
                        <th className={th}>Status</th>
                        <th className={th}>Open for</th>
                        <th className={th}>Latest note</th>
                        <th className={`${th} text-right`}>Impact</th>
                        <th className={`${th} relative pr-5`}>
                          <span className="sr-only">Actions</span>
                        </th>
                      </>
                    }
                  >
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
                            <StatusTag tone={tone}>{CCTV_LABEL[c.status]}</StatusTag>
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
                  </ItemsTable>
                </ItemsCard>
              }
              right={
                <>
                  <CheckCard id="check-h" title="Today’s check" tag={state.checkedToday ? <StatusTag tone="ok">Done</StatusTag> : <StatusTag tone="deg">Not logged</StatusTag>}>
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
                        {state.missedDays} day{state.missedDays === 1 ? '' : 's'} missed since {dayLabel(state.missedFrom)} (<span className="font-mono">−{missedLoss}</span>). Logging
                        today&rsquo;s check gives it back.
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
                  </CheckCard>

                  <SideCard id="trend-h" title="Health, last 7 days" aside={`${weekAgo} → ${state.health}`}>
                    <HealthTrendChart points={history} />
                  </SideCard>
                </>
              }
            />

            <ActivityLog
              placeLabel="Camera"
              range={range}
              onRange={setRange}
              chips={CHIPS.map((c) => ({ ...c, count: c.id === 'all' ? inPeriod.length : filterCctvLog(inPeriod, 'all', c.id, now).length }))}
              filter={filter}
              onFilter={setFilter}
              rows={filtered.map(toRow)}
              totalEver={log.length}
              onExport={runExport}
              exporting={exporting}
            />
          </>
        )}

        {drawer && (
          <ReportDrawer
            key={drawerKey}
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
      </PageBody>
    </PageShell>
  );
}
