'use client';

// Fire panel — the panel's "health", kept by the Ops controllers. Layout
// follows docs/design/fire-panel/FireMain.dc.html and is built from the same
// components as the CCTV page (components/health): a header with the panel's
// status, five figures, the active disablements and open faults beside the
// weekly test and the week's health, then the activity log. Changes are
// logged in a side panel (components/firePanel/FireReportDrawer).
//
// The rules are in lib/firePanel: a fire costs 5 until 24 hours pass with no
// new fire; a fault costs 3 until it's marked fixed; a disablement costs 5
// until its zone is re-enabled. Event mode and weekly tests cost nothing.
//
// Anyone on the team can see it; anyone but a viewer can log, record cover
// and mark faults fixed. Whoever logged something can edit it any time (with
// a kept history) and take it back for 15 minutes; a commander can do either
// at any time.

import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { ClipboardCheck, Info, Loader2, Plus } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/components/ProfileProvider';
import { stamp } from '@/components/healthLog';
import { HealthTrendChart } from '@/components/health/HealthTrendChart';
import { ActivityLog, type ActivityRow } from '@/components/health/ActivityLog';
import { useHealthLog } from '@/components/health/useHealthLog';
import {
  BAND_TONE,
  CheckCard,
  HealthBarLine,
  ItemsCard,
  ItemsTable,
  KpiStrip,
  KpiTile,
  PageBody,
  PageHeader,
  PageShell,
  SideCard,
  StatusTag,
  TwoColumns,
  btnPrimary,
  btnSecondary,
  btnSmall,
  formatSpan,
  hhmm,
  th,
  weekMoveText,
} from '@/components/health/kit';
import { FireReportDrawer, KIND_TONE, type DrawerMode, type FireDraft } from '@/components/firePanel/FireReportDrawer';
import { useToast } from '@/hooks/use-toast';
import { canEditEvent, describeChanges, type EditRecord } from '@/lib/healthEdits';
import { featureEnabled, profileName } from '@/lib/teams';
import {
  BAND_LABEL,
  EVACUATION_LABEL,
  EVENT_LABEL,
  HIT,
  LOG_RANGES,
  OUTCOME_LABEL,
  SCOPE_SHORT,
  WHOLE_PANEL,
  buildLog,
  canDeleteEvent,
  coverLabel,
  filterLog,
  fireDetails,
  healthBand,
  healthHistory,
  logRows,
  panelStateAt,
  pointsFor,
  type FirePanelEvent,
  type LogEntry,
  type LogRange,
  type LogTypeFilter,
} from '@/lib/firePanel';

const genId = () => `fp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const CHIPS: { id: LogTypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'fire', label: 'Fire' },
  { id: 'fault', label: 'Fault' },
  { id: 'disablement', label: 'Disablement' },
  { id: 'enable', label: 'Re-enabled' },
  { id: 'event', label: 'Event mode' },
  { id: 'test', label: 'Test' },
];

/** Words that, appearing in two disablements' reasons, suggest one cause. */
const CAUSES: { re: RegExp; label: string }[] = [
  { re: /weather|rain|wind|exposed/i, label: 'weather-exposed heads' },
  { re: /false alarm/i, label: 'repeated false alarms' },
  { re: /haze|smoke machine|fog/i, label: 'haze or smoke' },
  { re: /dust|works|contractor|building/i, label: 'building works' },
  { re: /steam|shower|kitchen|cooking/i, label: 'steam or cooking' },
  { re: /leak|water|damp/i, label: 'water ingress' },
];

/** Midnight at the start of this Monday (local). */
function weekStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export default function FirePanelPage() {
  const { user } = useAuth();
  const { profile, team, isMaster, loading: profileLoading } = useProfile();
  const { toast } = useToast();
  const teamId = profile?.teamId ?? null;
  const pageEnabled = isMaster || featureEnabled(team?.features, 'firePanel');
  const isCommander = isMaster || profile?.rank === 'commander';
  const canLog = !!user && (isMaster || profile?.rank !== 'viewer');
  const myName = profileName(profile) !== 'Unknown' ? profileName(profile) : user?.displayName || user?.email || 'Unknown';

  const { events, loaded, updatedAt, loadError, now } = useHealthLog<FirePanelEvent>('firePanelEvents', teamId, 'fire panel log');

  const state = useMemo(() => panelStateAt(events, now), [events, now]);
  const log = useMemo(() => buildLog(events, now), [events, now]);
  const history = useMemo(() => healthHistory(events, now, 7), [events, now]);
  const band = healthBand(state.health);

  const [drawer, setDrawer] = useState<DrawerMode | null>(null);
  const [drawerKey, setDrawerKey] = useState(0);
  const openDrawer = (m: DrawerMode) => {
    setDrawerKey((k) => k + 1);
    setDrawer(m);
  };
  const [filter, setFilter] = useState<LogTypeFilter>('all');
  const [range, setRange] = useState<LogRange>('7d');
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [ending, setEnding] = useState(false);

  /** The optional details of a draft, leaving out anything empty. */
  const details = (d: FireDraft): Partial<FirePanelEvent> => ({
    ...(d.note ? { note: d.note } : {}),
    ...(d.disablementScope ? { disablementScope: d.disablementScope } : {}),
    ...(d.coverMeasures.length ? { coverMeasures: d.coverMeasures } : {}),
    ...(d.plannedReenableAt ? { plannedReenableAt: d.plannedReenableAt } : {}),
    ...(d.authorisedBy ? { authorisedBy: d.authorisedBy } : {}),
    ...(d.outcome ? { outcome: d.outcome } : {}),
    ...(d.evacuation ? { evacuation: d.evacuation } : {}),
    ...(d.fireServiceAttended ? { fireServiceAttended: true } : {}),
    ...(d.eventName ? { eventName: d.eventName } : {}),
    ...(d.eventModeEndsAt ? { eventModeEndsAt: d.eventModeEndsAt } : {}),
    ...(d.callPointRef ? { callPointRef: d.callPointRef } : {}),
    ...(d.testResult ? { testResult: d.testResult } : {}),
    ...(d.contractorNotified ? { contractorNotified: true } : {}),
    ...(d.contractorName ? { contractorName: d.contractorName } : {}),
    ...(d.jobReference ? { jobReference: d.jobReference } : {}),
  });

  const base = () => ({ teamId: teamId as string, createdAt: Date.now(), createdBy: (user as { uid: string }).uid, createdByName: myName });

  const save = async (d: FireDraft) => {
    if (!user || !teamId) throw new Error('Not signed in to a team');
    if (d.type === 'cover') return;
    const type = d.type;
    const id = genId();
    const event: FirePanelEvent = {
      id,
      ...base(),
      type,
      at: d.at,
      points: pointsFor({ type }),
      ...(d.zone ? { zone: d.zone } : {}),
      ...(type === 'fault' ? { untilFixed: true } : {}),
      ...(type === 'enable' && d.target ? { enables: d.target.id } : {}),
      ...(type === 'fixed' && d.target ? { fixes: d.target.id, ...(d.target.zone ? { zone: d.target.zone } : {}) } : {}),
      ...(type === 'faultUpdate' && d.target ? { updates: d.target.id, ...(d.target.zone ? { zone: d.target.zone } : {}) } : {}),
      ...details(d),
    };
    await setDoc(doc(db, 'firePanelEvents', id), event);
    let extra: FirePanelEvent | null = null;
    if (d.alsoLogFault) {
      const fid = genId();
      extra = {
        id: fid,
        ...base(),
        type: 'fault',
        at: d.at,
        points: HIT.fault,
        untilFixed: true,
        zone: d.zone || WHOLE_PANEL,
        note: `Weekly test failed at call point ${d.callPointRef}.${d.note ? ` ${d.note}` : ''}`,
      };
      await setDoc(doc(db, 'firePanelEvents', fid), extra);
    }
    setDrawer(null);
    const after = panelStateAt([...events, event, ...(extra ? [extra] : [])], Math.max(Date.now(), d.at)).health;
    toast({
      title:
        type === 'fixed'
          ? 'Fault marked fixed'
          : type === 'faultUpdate'
            ? 'Update added'
            : type === 'test'
              ? `Weekly test logged${d.testResult === 'fail' ? ' (fail)' : ''}${extra ? ', with a fault' : ''}`
              : `${EVENT_LABEL[type]} logged`,
      description: `${event.zone ? `${event.zone} · ` : ''}Panel health ${after}%.`,
    });
  };

  // An edit rewrites the entry in place but appends what changed to its
  // history, so the log keeps a true record of what was first filed.
  const saveEdit = async (original: FirePanelEvent, d: FireDraft) => {
    if (!user) throw new Error('Not signed in');
    const coverOnly = d.type === 'cover';
    const type = coverOnly ? original.type : (d.type as FirePanelEvent['type']);
    const covers = (ids?: string[]) => (ids ?? []).map(coverLabel).join(', ');
    const yesNo = (b?: boolean) => (b ? 'Yes' : 'No');
    const t = (ms?: number) => (ms ? stamp(ms) : '');
    const changes = coverOnly
      ? describeChanges([{ label: 'Cover', before: covers(original.coverMeasures), after: covers(d.coverMeasures) }])
      : describeChanges([
          { label: 'Type', before: EVENT_LABEL[original.type], after: EVENT_LABEL[type] },
          ...(original.type !== 'enable' && original.type !== 'fixed' && original.type !== 'faultUpdate' && original.type !== 'eventEnd'
            ? [{ label: 'Zone', before: original.zone, after: d.zone }]
            : []),
          { label: 'Time', before: stamp(original.at), after: stamp(d.at) },
          ...(type === 'disablement'
            ? [
                { label: "What's disabled", before: original.disablementScope && SCOPE_SHORT[original.disablementScope], after: d.disablementScope && SCOPE_SHORT[d.disablementScope] },
                { label: 'Cover', before: covers(original.coverMeasures), after: covers(d.coverMeasures) },
                { label: 'Planned re-enable', before: t(original.plannedReenableAt), after: t(d.plannedReenableAt) },
                { label: 'Authorised by', before: original.authorisedBy, after: d.authorisedBy },
              ]
            : []),
          ...(type === 'fire'
            ? [
                { label: 'Outcome', before: original.outcome && OUTCOME_LABEL[original.outcome], after: d.outcome && OUTCOME_LABEL[d.outcome] },
                { label: 'Evacuation', before: original.evacuation && EVACUATION_LABEL[original.evacuation], after: d.evacuation && EVACUATION_LABEL[d.evacuation] },
                { label: 'Fire service attended', before: yesNo(original.fireServiceAttended), after: yesNo(d.fireServiceAttended) },
              ]
            : []),
          ...(type === 'event'
            ? [
                { label: 'Event', before: original.eventName, after: d.eventName },
                { label: 'Back to normal by', before: t(original.eventModeEndsAt), after: t(d.eventModeEndsAt) },
              ]
            : []),
          ...(type === 'test'
            ? [
                { label: 'Call point', before: original.callPointRef, after: d.callPointRef },
                { label: 'Result', before: original.testResult, after: d.testResult },
              ]
            : []),
          ...(type !== 'eventEnd'
            ? [
                { label: 'Contractor notified', before: yesNo(original.contractorNotified), after: yesNo(d.contractorNotified) },
                { label: 'Contractor', before: original.contractorName, after: d.contractorName },
                { label: 'Job reference', before: original.jobReference, after: d.jobReference },
              ]
            : []),
          { label: 'Notes', before: original.note, after: d.note, quoted: true },
        ]);
    if (!changes.length) {
      setDrawer(null);
      return;
    }
    const edit: EditRecord = { at: Date.now(), by: user.uid, byName: myName, changes };
    let updated: FirePanelEvent;
    if (coverOnly) {
      const { coverMeasures: _c, ...rest } = original;
      updated = { ...rest, ...(d.coverMeasures.length ? { coverMeasures: d.coverMeasures } : {}), edits: [...(original.edits ?? []), edit] };
    } else {
      const {
        note: _n, disablementScope: _s, coverMeasures: _c, plannedReenableAt: _p, authorisedBy: _a, outcome: _o, evacuation: _e, fireServiceAttended: _f,
        eventName: _en, eventModeEndsAt: _ee, callPointRef: _cp, testResult: _tr, contractorNotified: _cn, contractorName: _cc, jobReference: _j, zone: _z, untilFixed: _u,
        ...rest
      } = original;
      const keepZone = ['enable', 'fixed', 'faultUpdate', 'eventEnd'].includes(original.type) ? original.zone : d.zone;
      updated = {
        ...rest,
        type,
        at: d.at,
        points: pointsFor({ type }),
        ...(keepZone ? { zone: keepZone } : {}),
        // A fault counts until fixed; one changed into a fire no longer does.
        ...(type === 'fault' && (original.untilFixed || original.type === 'fire') ? { untilFixed: true } : {}),
        ...details(d),
        edits: [...(original.edits ?? []), edit],
      };
    }
    await setDoc(doc(db, 'firePanelEvents', original.id), updated);
    setDrawer(null);
    toast({ title: coverOnly ? 'Cover recorded' : 'Changes saved', description: changes.length === 1 ? changes[0] : `${changes.length} changes, kept in the entry's history.` });
  };

  const endEventMode = async () => {
    const ev = state.activeEvent;
    if (!user || !teamId || !ev) return;
    setEnding(true);
    try {
      const id = genId();
      await setDoc(doc(db, 'firePanelEvents', id), { id, ...base(), type: 'eventEnd', at: Date.now(), points: 0, ends: ev.id, ...(ev.zone ? { zone: ev.zone } : {}) } as FirePanelEvent);
      toast({ title: 'Back to normal mode', description: ev.eventName ? `${ev.eventName} event mode ended.` : undefined });
    } catch (err) {
      console.error('Could not end event mode:', err);
      toast({ title: 'Could not end event mode', variant: 'destructive' });
    } finally {
      setEnding(false);
    }
  };

  const remove = async (e: FirePanelEvent) => {
    try {
      await deleteDoc(doc(db, 'firePanelEvents', e.id));
      toast({ title: 'Entry removed' });
    } catch (err) {
      console.error('Could not remove fire panel report:', err);
      toast({ title: 'Could not remove that entry', variant: 'destructive' });
    }
  };

  if (!profileLoading && !pageEnabled) {
    return (
      <PageShell>
        <div className="flex min-h-[60vh] items-center justify-center px-4 text-center">
          <p className="max-w-md text-sm text-cv-muted">The Fire Panel isn&apos;t enabled for your team.</p>
        </div>
      </PageShell>
    );
  }

  // ---- Derived figures ----
  const inPeriod = filterLog(log, range, 'all', now);
  const filtered = filter === 'all' ? inPeriod : filterLog(inPeriod, 'all', filter, now);
  const rangeLabel = LOG_RANGES.find((r) => r.key === range)?.label ?? 'All time';

  const weekAgo = history[0]?.health ?? state.health;
  const fires7d = events.filter((e) => e.type === 'fire' && e.at <= now && e.at > now - 7 * 864e5).sort((a, b) => b.at - a.at);
  const dis = state.openDisablements;
  const uncovered = dis.filter((d) => !d.coverMeasures?.length).length;
  const faults = state.openFaults;
  const faultName = (f: FirePanelEvent) => f.zone || f.note?.split(/[.\n]/)[0] || 'Fault';

  const thisWeek = weekStart(now);
  const tests = events.filter((e) => e.type === 'test' && e.at <= now).sort((a, b) => b.at - a.at);
  const weekTest = tests.find((e) => e.at >= thisWeek);
  const lastTest = tests[0];

  const projection = (() => {
    if (!state.clearAt) return null;
    const health = panelStateAt(events, state.clearAt).health;
    return health !== state.health ? { at: state.clearAt, health } : null;
  })();

  const sharedCause = (() => {
    if (dis.length < 2) return null;
    for (const c of CAUSES) {
      const hit = dis.filter((d) => c.re.test(d.note ?? ''));
      if (hit.length >= 2) {
        const zones = hit.map((d) => d.zone || 'unnamed zone');
        return `Same cause on ${hit.length === 2 ? 'both' : `${hit.length} of them`} — ${c.label}. Worth one contractor visit for ${
          zones.length === 2 ? `both zones` : `all ${zones.length} zones`
        }.`;
      }
    }
    return null;
  })();

  // Header status, worst first.
  const statusTag = state.fireActive ? (
    <StatusTag tone="off" dot>
      Fire
    </StatusTag>
  ) : faults.length || dis.length ? (
    <StatusTag tone="flt" dot>
      {[faults.length ? (faults.length === 1 ? 'Fault' : `${faults.length} faults`) : null, dis.length ? plural(dis.length, 'disablement') : null].filter(Boolean).join(' · ')}
    </StatusTag>
  ) : (
    <StatusTag tone="ok" dot>
      Normal
    </StatusTag>
  );

  const toRow = (l: LogEntry): ActivityRow => {
    if (l.kind === 'cleared') {
      const f = l.run.filter((e) => e.type === 'fire').length;
      const t = l.run.filter((e) => e.type === 'fault').length;
      const what = [f && plural(f, 'fire'), t && plural(t, 'fault')].filter(Boolean).join(' and ');
      return {
        key: `cleared-${l.at}`,
        at: l.at,
        tone: 'ok',
        typeLabel: '24 hours clear',
        place: WHOLE_PANEL,
        note: `Health restored: ${what} no longer counted.`,
        by: 'Automatic',
        before: l.before,
        after: l.after,
      };
    }
    const e = l.event;
    const target = e.type === 'enable' ? events.find((d) => d.id === e.enables) : e.type === 'fixed' ? events.find((d) => d.id === e.fixes) : undefined;
    const meta = [...fireDetails(e), ...(e.type === 'fault' && !e.untilFixed ? ['Cleared after 24h (old rule)'] : [])];
    return {
      key: e.id,
      at: e.at,
      tone: KIND_TONE[e.type],
      typeLabel: EVENT_LABEL[e.type],
      place: e.zone || target?.zone || (e.type === 'event' || e.type === 'eventEnd' || e.type === 'test' ? WHOLE_PANEL : 'No zone given'),
      meta: meta.join(' · ') || undefined,
      note: e.note,
      edits: e.edits,
      by: e.createdByName,
      loggedAt: e.createdAt - e.at > 10 * 60_000 ? e.createdAt : undefined,
      before: l.before,
      after: l.after,
      onEdit: canEditEvent(e, user?.uid, isCommander, canLog) ? () => openDrawer({ kind: 'edit', event: e }) : undefined,
      onDelete: canDeleteEvent(e, user?.uid, isCommander, now) ? () => remove(e) : undefined,
      deleteTitle: isCommander ? 'Remove entry' : 'Take this back (for 15 minutes after logging)',
    };
  };

  const runExport = async (kind: 'xlsx' | 'pdf') => {
    setExporting(kind);
    try {
      const mod = await import('@/lib/healthLogExport');
      const rows = logRows(filtered);
      const n = (k: string) => rows.filter((r) => r.kind === k).length;
      await mod[kind === 'xlsx' ? 'exportLogXlsx' : 'exportLogPdf'](rows, {
        title: 'Fire panel activity log',
        fileSlug: 'fire-panel-log',
        placeLabel: 'Zone',
        teamName: team?.name ?? 'INVICTUS',
        rangeLabel,
        kindLabel: filter === 'all' ? 'All kinds' : `${CHIPS.find((c) => c.id === filter)?.label} only`,
        healthNow: state.health,
        summary:
          `${plural(n('Fire'), 'fire')}, ${plural(n('Fault'), 'fault')}, ${plural(n('Disablement'), 'disablement')}, ${plural(n('Re-enabled'), 're-enable')}, ` +
          `${plural(n('Weekly test'), 'weekly test')} in this period. ` +
          `Scoring: fire -${HIT.fire}% until 24 hours pass with no new fire; fault -${HIT.fault}% until fixed; disablement -${HIT.disablement}% until re-enabled.`,
        alertKinds: ['Fire', 'Disablement'],
        generatedAt: new Date(),
      });
    } catch (err) {
      console.error('Fire panel export failed:', err);
      toast({ title: 'Export failed', variant: 'destructive' });
    } finally {
      setExporting(null);
    }
  };

  return (
    <PageShell>
      <PageBody>
        <PageHeader
          crumbs={['Estates', 'Fire safety']}
          title="Fire panel"
          status={
            <>
              {statusTag}
              {state.activeEvent && (
                <StatusTag tone="chk">Event mode{state.activeEvent.eventName ? ` · ${state.activeEvent.eventName}` : ''}</StatusTag>
              )}
              {loadError ? (
                <span>Not connected</span>
              ) : (
                <span>
                  {state.fireActive ? 'Fire condition in the last 24 hours' : 'No fire condition'} · updated <span className="font-mono">{updatedAt ? hhmm(updatedAt) : '--:--'}</span>
                </span>
              )}
            </>
          }
          actions={
            canLog && (
              <>
                {state.activeEvent && (
                  <button onClick={endEventMode} disabled={ending} className={btnSecondary}>
                    {ending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} End event mode
                  </button>
                )}
                <button onClick={() => openDrawer({ kind: 'log', initial: 'test' })} className={btnSecondary}>
                  <ClipboardCheck className="h-4 w-4" aria-hidden /> Log weekly test
                </button>
                <button onClick={() => openDrawer({ kind: 'log' })} className={btnPrimary}>
                  <Plus className="h-4 w-4" aria-hidden /> Log a change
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
            <KpiStrip label="Panel summary" min={200}>
              <KpiTile
                wide
                label="Panel health"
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
                label="Fire events"
                dot="off"
                value={fires7d.length}
                foot={fires7d.length ? <>Last <span className="font-mono text-cv-text">{stamp(fires7d[0].at)}</span></> : 'None in the last 7 days'}
              />
              <KpiTile
                label="Disablements"
                dot="dis"
                value={dis.length}
                foot={
                  dis.length ? (
                    <>
                      Longest <span className="font-mono text-cv-text">{formatSpan(now - dis[0].at)}</span> · {uncovered ? `${uncovered} no cover logged` : 'all covered'}
                    </>
                  ) : (
                    'Full detection'
                  )
                }
              />
              <KpiTile
                label="Open faults"
                dot="flt"
                value={faults.length}
                foot={<span className="block truncate">{faults.length === 1 ? faultName(faults[0].fault) : faults.length ? `${faults.length} open` : 'None open'}</span>}
              />
              <KpiTile label="Power" mono={false} value="Not tracked" valueClass="!text-[24px] text-cv-muted" foot="The panel's power isn't reported to INVICTUS" />
            </KpiStrip>

            <TwoColumns
              left={
                <>
                  <ItemsCard
                    id="dis-h"
                    title="Active disablements"
                    count={dis.length}
                    aside="Areas without detection — each needs cover in place"
                    empty={dis.length === 0 ? 'No disablements. Full detection coverage.' : null}
                    footer={
                      sharedCause && (
                        <div className="flex items-center gap-2.5 border-t border-cv-divider bg-cv-subtle px-5 py-3 text-[13px] text-cv-text-2">
                          <Info className="h-4 w-4 shrink-0 text-cv-muted" aria-hidden />
                          {sharedCause}
                        </div>
                      )
                    }
                  >
                    <ItemsTable
                      minWidth={760}
                      head={
                        <>
                          <th className={`${th} pl-5`}>Zone / devices</th>
                          <th className={th}>Disabled for</th>
                          <th className={th}>Reason</th>
                          <th className={th}>Cover in place</th>
                          <th className={`${th} text-right`}>Impact</th>
                          <th className={`${th} relative pr-5`}>
                            <span className="sr-only">Actions</span>
                          </th>
                        </>
                      }
                    >
                      {dis.map((d) => (
                        <tr key={d.id} className="border-t border-cv-divider align-top">
                          <td className="py-4 pl-5 pr-3">
                            <div className="font-[600]">{d.zone || 'Unnamed zone'}</div>
                            {d.disablementScope && <div className="mt-0.5 text-[12px] text-cv-muted">{SCOPE_SHORT[d.disablementScope]}</div>}
                            {d.authorisedBy && <div className="mt-0.5 text-[12px] text-cv-muted">Authorised by {d.authorisedBy}</div>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-4">
                            <div className="font-mono font-[500]">{formatSpan(now - d.at)}</div>
                            <div className="mt-0.5 text-[12px] text-cv-muted">{stamp(d.at)}</div>
                            {d.plannedReenableAt && (
                              <div className={`mt-0.5 text-[12px] ${d.plannedReenableAt < now ? 'font-[600] text-cv-off-fg' : 'text-cv-muted'}`}>
                                {d.plannedReenableAt < now ? 'Overdue: ' : 'Until '}
                                {stamp(d.plannedReenableAt)}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[240px] px-3 py-4 text-cv-text-2">{d.note || <span className="text-cv-muted">—</span>}</td>
                          <td className="px-3 py-4">
                            {d.coverMeasures?.length ? (
                              <div className="flex flex-wrap gap-1.5">
                                {d.coverMeasures.map((c) => (
                                  <span key={c} className="whitespace-nowrap rounded-full bg-cv-pill px-2 py-0.5 text-[12px] font-[500]">
                                    {coverLabel(c)}
                                  </span>
                                ))}
                                {canLog && (
                                  <button onClick={() => openDrawer({ kind: 'cover', event: d })} aria-label={`Change cover for ${d.zone}`} className="text-[12px] text-cv-muted underline">
                                    Change
                                  </button>
                                )}
                              </div>
                            ) : canLog ? (
                              <button
                                onClick={() => openDrawer({ kind: 'cover', event: d })}
                                className="h-8 whitespace-nowrap rounded-[6px] border border-dashed border-cv-dis-dash bg-cv-dis-box px-2.5 text-[12px] font-[600] text-cv-dis-fg"
                              >
                                + Record cover
                              </button>
                            ) : (
                              <span className="text-[12px] font-[600] text-cv-dis-fg">None recorded</span>
                            )}
                          </td>
                          <td className="px-3 py-4 text-right font-mono font-[500] text-cv-off-fg">−{HIT.disablement}</td>
                          <td className="py-3 pl-3 pr-5 text-right">
                            {canLog && (
                              <button onClick={() => openDrawer({ kind: 'log', initial: 'enable', enables: d.id })} className={`${btnSmall} ml-auto`}>
                                Re-enable
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </ItemsTable>
                  </ItemsCard>

                  <ItemsCard id="flt-h" title="Open faults" count={faults.length} empty={faults.length === 0 ? 'No open faults.' : null}>
                    {faults.map(({ fault: f, updates, expiresAt }, i) => {
                      const latest = updates[updates.length - 1];
                      return (
                        <div key={f.id} className={`flex flex-wrap items-start gap-4 px-5 py-[18px] ${i ? 'border-t border-cv-divider' : ''}`}>
                          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-[600]">{f.zone || 'Fault'}</span>
                              <StatusTag tone="flt">Fault</StatusTag>
                            </div>
                            {f.note && <div className="text-[14px] text-cv-text-2">{f.note}</div>}
                            {latest && (
                              <div className="text-[13px] text-cv-text-2">
                                <span className="font-[600]">Update {hhmm(latest.at)}:</span> {latest.note}
                              </div>
                            )}
                            <div className="text-[12px] text-cv-muted">
                              Open <span className="font-mono text-cv-text">{formatSpan(now - f.at)}</span> · since {stamp(f.at)} · {f.createdByName} · health −{HIT.fault}{' '}
                              {expiresAt ? `until ${stamp(expiresAt)}` : 'until fixed'}
                            </div>
                          </div>
                          {canLog && (
                            <div className="flex gap-2">
                              <button onClick={() => openDrawer({ kind: 'update', fault: f })} className={btnSmall}>
                                Add update
                              </button>
                              <button onClick={() => openDrawer({ kind: 'fix', fault: f })} className={btnSmall}>
                                Mark fixed
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </ItemsCard>
                </>
              }
              right={
                <>
                  <CheckCard
                    id="test-h"
                    title="Weekly alarm test"
                    tag={
                      weekTest ? (
                        weekTest.testResult === 'fail' ? (
                          <StatusTag tone="off">Failed</StatusTag>
                        ) : (
                          <StatusTag tone="ok">Done</StatusTag>
                        )
                      ) : (
                        <StatusTag tone="flt">Not logged</StatusTag>
                      )
                    }
                  >
                    <p className="m-0 text-[14px] leading-5 text-cv-text-2">Test one manual call point, rotating through them each week, and log which one.</p>
                    <div className="grid grid-cols-2 gap-2 text-[12px]">
                      <div className="rounded-[8px] border border-cv-divider bg-cv-subtle p-2.5">
                        <div className="text-cv-muted">Last test</div>
                        <div className="mt-0.5 font-[600]">{lastTest ? stamp(lastTest.at) : 'None yet'}</div>
                      </div>
                      <div className="rounded-[8px] border border-cv-divider bg-cv-subtle p-2.5">
                        <div className="text-cv-muted">Last call point</div>
                        <div className="mt-0.5 font-mono font-[600]">{lastTest?.callPointRef ?? '—'}</div>
                      </div>
                    </div>
                    {canLog && (
                      <button onClick={() => openDrawer({ kind: 'log', initial: 'test' })} className={weekTest ? btnSecondary : btnPrimary}>
                        Log weekly test
                      </button>
                    )}
                  </CheckCard>

                  <SideCard id="trend-h" title="Health, last 7 days" aside={`${weekAgo} → ${state.health}`}>
                    <HealthTrendChart points={history} projection={projection} />
                  </SideCard>
                </>
              }
            />

            <ActivityLog
              placeLabel="Zone"
              range={range}
              onRange={setRange}
              chips={CHIPS.map((c) => ({ ...c, count: c.id === 'all' ? inPeriod.length : filterLog(inPeriod, 'all', c.id, now).length }))}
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
          <FireReportDrawer
            key={drawerKey}
            mode={drawer}
            events={events}
            now={Date.now()}
            onClose={() => setDrawer(null)}
            onSave={(d) => (drawer.kind === 'edit' || drawer.kind === 'cover' ? saveEdit(drawer.event, d) : save(d))}
          />
        )}
      </PageBody>
    </PageShell>
  );
}
