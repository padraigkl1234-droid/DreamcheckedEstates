'use client';

// "Log a fire panel change": the Fire Panel's side panel, built on the same
// shell and form pieces as the CCTV one (components/health). Its fields
// change with the type of change. Layout follows
// docs/design/fire-panel/FireReport.dc.html.
//
// It also serves the page's smaller actions — recording cover on a
// disablement, marking a fault fixed, adding an update to one — and editing
// any entry afterwards. It only gathers the report; the page saves it.

import React, { useMemo, useState } from 'react';
import { stamp, toLocalInput } from '@/components/healthLog';
import { ReportDrawerShell, previewText } from '@/components/health/ReportDrawerShell';
import { ChipMultiSelect, ContractorBox, ToggleCardGroup, field, fieldLabel, fieldSmall, recentNames, textarea, type ToggleOption, type Tone } from '@/components/health/kit';
import {
  COVER_MEASURES,
  EVACUATION_LABEL,
  HIT,
  MAX_BACKDATE_MS,
  OUTCOME_LABEL,
  SCOPE_LABEL,
  SCOPE_SHORT,
  WHOLE_PANEL,
  knownZones,
  panelStateAt,
  pointsFor,
  type DisablementScope,
  type Evacuation,
  type FireEventType,
  type FireOutcome,
  type FirePanelEvent,
} from '@/lib/firePanel';

/** The six things the "What happened?" cards offer. */
export type FireKind = 'fire' | 'fault' | 'disablement' | 'enable' | 'event' | 'test';

export const KIND_TONE: Record<FireEventType, Tone> = {
  fire: 'off',
  fault: 'flt',
  fixed: 'ok',
  faultUpdate: 'flt',
  disablement: 'dis',
  enable: 'ok',
  event: 'chk',
  eventEnd: 'chk',
  test: 'tst',
};

export type DrawerMode =
  | { kind: 'log'; initial?: FireKind; enables?: string }
  | { kind: 'edit'; event: FirePanelEvent }
  | { kind: 'cover'; event: FirePanelEvent }
  | { kind: 'fix'; fault: FirePanelEvent }
  | { kind: 'update'; fault: FirePanelEvent };

export interface FireDraft {
  type: FireEventType | 'cover';
  at: number;
  zone: string;
  note: string;
  /** On a re-enable: the disablement. On a fix or update: the fault. */
  target?: FirePanelEvent;
  disablementScope?: DisablementScope;
  coverMeasures: string[];
  plannedReenableAt?: number;
  authorisedBy: string;
  outcome?: FireOutcome;
  evacuation?: Evacuation;
  fireServiceAttended: boolean;
  eventName: string;
  eventModeEndsAt?: number;
  callPointRef: string;
  testResult?: 'pass' | 'fail';
  /** A failed test: log a fault for it as well. */
  alsoLogFault: boolean;
  contractorNotified: boolean;
  contractorName: string;
  jobReference: string;
}

const NEW_ZONE = '__new__';

/** What an entry's type may become when edited. */
const EDITABLE: Partial<Record<FireEventType, FireKind[]>> = {
  fire: ['fire', 'fault'],
  fault: ['fire', 'fault'],
  disablement: ['disablement'],
  enable: ['enable'],
  event: ['event'],
  test: ['test'],
};

const fromInput = (v: string) => (v ? new Date(v).getTime() : undefined);

export function FireReportDrawer({
  mode,
  events,
  now,
  onClose,
  onSave,
}: {
  mode: DrawerMode;
  events: FirePanelEvent[];
  now: number;
  onClose: () => void;
  onSave: (draft: FireDraft) => Promise<void>;
}) {
  const editing = mode.kind === 'edit' ? mode.event : mode.kind === 'cover' ? mode.event : undefined;
  const simple = mode.kind === 'fix' || mode.kind === 'update' || (editing && ['fixed', 'faultUpdate', 'eventEnd'].includes(editing.type));
  const coverOnly = mode.kind === 'cover';

  const state = useMemo(() => panelStateAt(events, now), [events, now]);
  const zones = useMemo(() => knownZones(events).filter((z) => z !== WHOLE_PANEL), [events]);
  const contractors = useMemo(() => recentNames(events, (e) => e.contractorName), [events]);
  const authorisers = useMemo(() => recentNames(events, (e) => e.authorisedBy), [events]);

  const initialKind: FireKind | null =
    mode.kind === 'log' ? mode.initial ?? null : editing && EDITABLE[editing.type] ? (editing.type as FireKind) : null;
  const [kind, setKind] = useState<FireKind | null>(initialKind);
  const initialZone = editing?.zone ?? (mode.kind === 'log' && (mode.initial === 'event' || mode.initial === 'test') ? WHOLE_PANEL : '');
  const [zoneChoice, setZoneChoice] = useState(initialZone && !zones.includes(initialZone) && initialZone !== WHOLE_PANEL ? NEW_ZONE : initialZone);
  const [newZone, setNewZone] = useState(initialZone && !zones.includes(initialZone) && initialZone !== WHOLE_PANEL ? initialZone : '');
  const [enables, setEnables] = useState(mode.kind === 'log' ? mode.enables ?? (state.openDisablements.length === 1 ? state.openDisablements[0].id : '') : '');
  const [scope, setScope] = useState<DisablementScope>(editing?.disablementScope ?? 'part');
  const [covers, setCovers] = useState<string[]>(editing?.coverMeasures ?? []);
  const [planned, setPlanned] = useState(editing?.plannedReenableAt ? toLocalInput(editing.plannedReenableAt) : '');
  const [authorisedBy, setAuthorisedBy] = useState(editing?.authorisedBy ?? '');
  const [outcome, setOutcome] = useState<FireOutcome>(editing?.outcome ?? 'falseEquipment');
  const [evacuation, setEvacuation] = useState<Evacuation>(editing?.evacuation ?? 'none');
  const [fireService, setFireService] = useState(!!editing?.fireServiceAttended);
  const [eventName, setEventName] = useState(editing?.eventName ?? '');
  const [eventEnds, setEventEnds] = useState(editing?.eventModeEndsAt ? toLocalInput(editing.eventModeEndsAt) : '');
  const [callPoint, setCallPoint] = useState(editing?.callPointRef ?? '');
  const [testResult, setTestResult] = useState<'pass' | 'fail' | null>(editing?.testResult ?? null);
  const [alsoFault, setAlsoFault] = useState(true);
  const [when, setWhen] = useState(() => toLocalInput(editing?.at ?? now));
  const [note, setNote] = useState(editing?.note ?? '');
  const [contractor, setContractor] = useState({ notified: !!editing?.contractorNotified, name: editing?.contractorName ?? '', jobRef: editing?.jobReference ?? '' });
  const [confirmNoCover, setConfirmNoCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const zone = zoneChoice === NEW_ZONE ? newZone.trim() : zoneChoice;
  const fault = mode.kind === 'fix' || mode.kind === 'update' ? mode.fault : undefined;
  const target =
    kind === 'enable'
      ? editing
        ? events.find((d) => d.id === editing.enables)
        : state.openDisablements.find((d) => d.id === enables)
      : fault;

  const at = editing && when === toLocalInput(editing.at) ? editing.at : new Date(when).getTime();
  const whenValid = Number.isFinite(at) && at <= now + 60_000 && (!!editing || at >= now - MAX_BACKDATE_MS);
  const type: FireEventType | 'cover' | null = coverOnly
    ? 'cover'
    : mode.kind === 'fix'
      ? 'fixed'
      : mode.kind === 'update'
        ? 'faultUpdate'
        : simple && editing
          ? editing.type
          : kind;

  const preview = useMemo(() => {
    if (!type || type === 'cover' || !whenValid) return null;
    if (type === 'enable' && !target) return null;
    const rest = editing ? events.filter((e) => e.id !== editing.id) : events;
    const probe: FirePanelEvent = {
      ...(editing ?? { id: '__draft__', teamId: '', createdAt: now, createdBy: '', createdByName: '' }),
      type,
      at,
      points: pointsFor({ type }),
      ...(type === 'fault' && !editing ? { untilFixed: true } : {}),
      ...(type === 'enable' && target ? { enables: target.id } : {}),
      ...(type === 'fixed' && fault ? { fixes: fault.id } : {}),
    } as FirePanelEvent;
    const extra: FirePanelEvent[] =
      type === 'test' && testResult === 'fail' && alsoFault && !editing
        ? [{ id: '__fault__', teamId: '', type: 'fault', at, points: HIT.fault, untilFixed: true, createdAt: now, createdBy: '', createdByName: '' }]
        : [];
    return { before: state.health, after: panelStateAt([...rest, probe, ...extra], Math.max(now, at)).health };
  }, [type, whenValid, target, editing, events, now, at, fault, testResult, alsoFault, state.health]);

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (!type) return setError('Pick what happened.');
    if (!coverOnly && !whenValid) {
      return setError(editing ? "That time doesn't work: it can't be in the future." : "That time doesn't work: it can't be in the future or more than 7 days ago.");
    }
    if (!simple && !coverOnly) {
      if (type === 'enable' && !target) return setError('Pick which disablement is being re-enabled.');
      if (type !== 'enable' && !zone) return setError('Pick a zone.');
      if ((type === 'disablement' || type === 'fault') && !note.trim()) return setError(`Give a reason for the ${type === 'fault' ? 'fault' : 'disablement'}.`);
      if (type === 'disablement' && !authorisedBy.trim()) return setError('Who authorised the disablement?');
      if (type === 'test' && !callPoint.trim()) return setError('Which call point was tested?');
      if (type === 'test' && !testResult) return setError('Did the test pass or fail?');
      if (type === 'enable' && target && at < target.at) return setError("It can't be re-enabled before it was disabled.");
    }
    if (type === 'fixed' && fault && at < fault.at) return setError("It can't be fixed before the fault was reported.");
    if (type === 'faultUpdate' && !note.trim()) return setError('Write the update.');
    if (editing?.type === 'disablement' && !coverOnly) {
      const by = events.find((e) => e.type === 'enable' && e.enables === editing.id);
      if (by && at > by.at) return setError(`It was re-enabled at ${stamp(by.at)}, so it can't have been disabled after that.`);
    }
    if (editing?.type === 'fault') {
      const by = events.find((e) => e.type === 'fixed' && e.fixes === editing.id);
      if (by && at > by.at) return setError(`It was fixed at ${stamp(by.at)}, so it can't have been reported after that.`);
    }
    if (type === 'disablement' && !covers.length && !confirmNoCover) {
      setConfirmNoCover(true);
      return;
    }
    setSaving(true);
    try {
      await onSave({
        type,
        at: coverOnly && editing ? editing.at : at,
        zone: type === 'enable' ? target?.zone ?? '' : zone,
        note: note.trim(),
        target,
        ...(type === 'disablement' ? { disablementScope: scope, plannedReenableAt: fromInput(planned) } : {}),
        coverMeasures: type === 'disablement' || coverOnly ? covers : [],
        authorisedBy: type === 'disablement' ? authorisedBy.trim() : '',
        ...(type === 'fire' ? { outcome, evacuation } : {}),
        fireServiceAttended: type === 'fire' && fireService,
        eventName: type === 'event' ? eventName.trim() : '',
        eventModeEndsAt: type === 'event' ? fromInput(eventEnds) : undefined,
        callPointRef: type === 'test' ? callPoint.trim() : '',
        ...(type === 'test' && testResult ? { testResult } : {}),
        alsoLogFault: type === 'test' && testResult === 'fail' && alsoFault && !editing,
        contractorNotified: !coverOnly && contractor.notified,
        contractorName: coverOnly ? '' : contractor.name.trim(),
        jobReference: coverOnly ? '' : contractor.jobRef.trim(),
      });
    } catch (e) {
      console.error('Could not save the fire panel report:', e);
      setError('That did not save. Check your connection and that the Firestore rules have been published.');
      setSaving(false);
    }
  };

  // ---- Wording ----
  const title = coverOnly
    ? 'Record cover'
    : mode.kind === 'fix'
      ? 'Mark fault fixed'
      : mode.kind === 'update'
        ? 'Add an update'
        : editing
          ? 'Edit fire panel entry'
          : 'Log a fire panel change';
  const subtitle = coverOnly
    ? `${editing?.zone ?? 'Disablement'} · what's covering the area while detection is off.`
    : fault
      ? `${fault.zone || 'Fault'} · reported ${stamp(fault.at)}`
      : editing
        ? "Your changes are kept in the entry's history."
        : 'Goes in the fire log and updates panel health.';
  const saveLabel = confirmNoCover && type === 'disablement' ? 'Save anyway' : coverOnly ? 'Save cover' : mode.kind === 'fix' ? 'Mark fixed' : mode.kind === 'update' ? 'Add update' : editing ? 'Save changes' : 'Save to log';

  const allowed = editing ? EDITABLE[editing.type] ?? [] : null;
  const kinds: ToggleOption<FireKind>[] = (
    [
      { id: 'fire', label: 'Fire / alarm', hint: `Activation · −${HIT.fire}`, tone: 'off' },
      { id: 'fault', label: 'Fault', hint: `Panel or device · −${HIT.fault}`, tone: 'flt' },
      { id: 'disablement', label: 'Disablement', hint: `Detection off · −${HIT.disablement}`, tone: 'dis' },
      { id: 'enable', label: 'Re-enable', hint: 'Gives it back', tone: 'ok' },
      { id: 'event', label: 'Event mode', hint: 'Haze / smoke', tone: 'chk' },
      { id: 'test', label: 'Weekly test', hint: 'Call point', tone: 'tst' },
    ] as ToggleOption<FireKind>[]
  ).map((o) => ({
    ...o,
    disabled: (allowed && !allowed.includes(o.id)) || (!editing && o.id === 'enable' && state.openDisablements.length === 0),
    disabledHint: editing ? "Can't change to this" : 'Nothing disabled',
  }));

  const timeField = (label: string) => (
    <div className="flex flex-col gap-2">
      <label htmlFor="fp-when" className={fieldLabel}>
        {label}
      </label>
      <input
        id="fp-when"
        type="datetime-local"
        value={when}
        max={toLocalInput(now)}
        min={editing ? undefined : toLocalInput(now - MAX_BACKDATE_MS)}
        onChange={(e) => setWhen(e.target.value)}
        className={`${field} font-mono`}
      />
    </div>
  );
  const noteField = (label: string, required: boolean, placeholder: string) => (
    <div className="flex flex-col gap-2">
      <label htmlFor="fp-note" className={fieldLabel}>
        {label}
        {required && <span className="font-[400] text-cv-muted"> (required)</span>}
      </label>
      <textarea id="fp-note" rows={3} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} placeholder={placeholder} className={textarea} />
    </div>
  );
  const contractorBox = (
    <ContractorBox
      idPrefix="fp"
      label="Fire alarm contractor notified"
      placeholder="Fire alarm contractor"
      value={contractor}
      onChange={setContractor}
      suggestions={contractors}
    />
  );

  return (
    <ReportDrawerShell
      title={title}
      subtitle={subtitle}
      formId="fp-report"
      onClose={onClose}
      onSubmit={submit}
      preview={coverOnly ? 'no change' : previewText(preview)}
      saveLabel={saveLabel}
      saving={saving}
      error={error}
    >
      {coverOnly ? (
        <ChipMultiSelect legend="Cover while disabled" sub="Pick all in place" options={COVER_MEASURES} values={covers} onToggle={(id) => setCovers((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))} />
      ) : simple ? (
        <>
          {fault && (
            <div className="rounded-[10px] border border-cv-border bg-cv-subtle p-4 text-[14px] text-cv-text-2">
              <div className="font-[600] text-cv-text">{fault.zone || 'Fault'}</div>
              {fault.note && <div className="mt-1">{fault.note}</div>}
            </div>
          )}
          {timeField(type === 'fixed' ? 'Fixed at' : type === 'eventEnd' ? 'Ended at' : 'Time')}
          {noteField(type === 'fixed' ? 'What fixed it' : type === 'faultUpdate' ? 'Update' : 'Notes', type === 'faultUpdate', type === 'faultUpdate' ? 'Part ordered, engineer booked…' : '')}
          {type !== 'eventEnd' && contractorBox}
        </>
      ) : (
        <>
          <ToggleCardGroup
            legend="What happened?"
            options={kinds}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setConfirmNoCover(false);
              if ((k === 'event' || k === 'test') && !zoneChoice) setZoneChoice(WHOLE_PANEL);
            }}
          />

          {kind === 'enable' ? (
            <div className="flex flex-col gap-2">
              <label htmlFor="fp-zone" className={fieldLabel}>
                Zone
              </label>
              {editing ? (
                <div className="flex h-11 items-center rounded-[8px] border border-cv-divider bg-cv-subtle px-3 text-[14px]">{editing.zone || target?.zone || 'Disablement'}</div>
              ) : (
                <select id="fp-zone" value={enables} onChange={(e) => setEnables(e.target.value)} className={field}>
                  <option value="">Choose a disabled zone</option>
                  {state.openDisablements.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.zone || 'Unnamed zone'}
                      {d.disablementScope ? ` — ${SCOPE_SHORT[d.disablementScope].toLowerCase()}` : ''} (since {stamp(d.at)})
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <label htmlFor="fp-zone" className={fieldLabel}>
                Zone
              </label>
              <select id="fp-zone" value={zoneChoice} onChange={(e) => setZoneChoice(e.target.value)} className={field}>
                <option value="">Choose a zone</option>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
                <option value={WHOLE_PANEL}>{WHOLE_PANEL}</option>
                <option value={NEW_ZONE}>Another zone…</option>
              </select>
              {zoneChoice === NEW_ZONE && (
                <input aria-label="Zone name" value={newZone} onChange={(e) => setNewZone(e.target.value)} placeholder="Zone or device name" maxLength={80} className={field} autoFocus />
              )}
            </div>
          )}

          {kind === 'disablement' && (
            <div className="flex flex-col gap-[22px]">
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-scope" className={fieldLabel}>
                  What&rsquo;s disabled
                </label>
                <select id="fp-scope" value={scope} onChange={(e) => setScope(e.target.value as DisablementScope)} className={field}>
                  {(Object.keys(SCOPE_LABEL) as DisablementScope[]).map((s) => (
                    <option key={s} value={s}>
                      {SCOPE_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2.5 rounded-[10px] border border-cv-dis-line bg-cv-dis-box p-4">
                <div id="fp-cover" className="text-[13px] font-[600] text-cv-dis-fg">
                  Cover while disabled
                </div>
                <div role="group" aria-labelledby="fp-cover">
                  <ChipMultiSelect
                    bare
                    options={COVER_MEASURES}
                    values={covers}
                    onToggle={(id) => {
                      setConfirmNoCover(false);
                      setCovers((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
                    }}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="fp-until" className="text-[12px] font-[500] text-cv-muted">
                      Planned re-enable
                    </label>
                    <input id="fp-until" type="datetime-local" value={planned} onChange={(e) => setPlanned(e.target.value)} className={`${fieldSmall} font-mono`} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="fp-auth" className="text-[12px] font-[500] text-cv-muted">
                      Authorised by (required)
                    </label>
                    <input id="fp-auth" value={authorisedBy} onChange={(e) => setAuthorisedBy(e.target.value)} list="fp-auth-list" placeholder="Name" maxLength={80} className={fieldSmall} />
                    <datalist id="fp-auth-list">
                      {authorisers.map((a) => (
                        <option key={a} value={a} />
                      ))}
                    </datalist>
                  </div>
                </div>
                {confirmNoCover && !covers.length && (
                  <p role="alert" className="m-0 text-[13px] font-[600] text-cv-dis-fg">
                    No cover recorded — save anyway?
                  </p>
                )}
              </div>
            </div>
          )}

          {kind === 'fire' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-outcome" className={fieldLabel}>
                  Outcome
                </label>
                <select id="fp-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as FireOutcome)} className={field}>
                  {(Object.keys(OUTCOME_LABEL) as FireOutcome[]).map((o) => (
                    <option key={o} value={o}>
                      {OUTCOME_LABEL[o]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-evac" className={fieldLabel}>
                  Evacuation
                </label>
                <select id="fp-evac" value={evacuation} onChange={(e) => setEvacuation(e.target.value as Evacuation)} className={field}>
                  {(Object.keys(EVACUATION_LABEL) as Evacuation[]).map((v) => (
                    <option key={v} value={v}>
                      {EVACUATION_LABEL[v]}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex min-h-6 items-center gap-2.5 text-[14px] font-[500] sm:col-span-2">
                <input type="checkbox" checked={fireService} onChange={(e) => setFireService(e.target.checked)} className="m-0 h-[18px] w-[18px] accent-[#16181D]" />
                Fire service attended
              </label>
            </div>
          )}

          {kind === 'event' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-ev" className={fieldLabel}>
                  Event
                </label>
                <input id="fp-ev" value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="Event name" maxLength={120} className={field} />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-end" className={fieldLabel}>
                  Back to normal mode by
                </label>
                <input id="fp-end" type="datetime-local" value={eventEnds} onChange={(e) => setEventEnds(e.target.value)} className={`${field} font-mono`} />
              </div>
              <p className="m-0 text-[12px] text-cv-muted sm:col-span-2">Shown on the page until someone logs it back to normal mode.</p>
            </div>
          )}

          {kind === 'test' && (
            <div className="flex flex-col gap-[22px]">
              <div className="flex flex-col gap-2">
                <label htmlFor="fp-mcp" className={fieldLabel}>
                  Call point <span className="font-[400] text-cv-muted">(required)</span>
                </label>
                <input
                  id="fp-mcp"
                  value={callPoint}
                  onChange={(e) => setCallPoint(e.target.value)}
                  list="fp-mcp-list"
                  placeholder="e.g. MCP 12 — Food Court exit"
                  maxLength={80}
                  className={`${field} font-mono placeholder:font-sans`}
                />
                <datalist id="fp-mcp-list">
                  {recentNames(events, (e) => e.callPointRef).map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <ToggleCardGroup<'pass' | 'fail'>
                legend="Result"
                columns={2}
                value={testResult}
                onChange={setTestResult}
                options={[
                  { id: 'pass', label: 'Pass', hint: 'Panel and sounders responded', tone: 'ok' },
                  { id: 'fail', label: 'Fail', hint: 'Something didn’t respond', tone: 'off' },
                ]}
              />
              {testResult === 'fail' && !editing && (
                <label className="-mt-2 flex min-h-6 items-center gap-2.5 text-[14px] font-[500]">
                  <input type="checkbox" checked={alsoFault} onChange={(e) => setAlsoFault(e.target.checked)} className="m-0 h-[18px] w-[18px] accent-[#16181D]" />
                  Also log a fault for it (−{HIT.fault} until fixed)
                </label>
              )}
            </div>
          )}

          {timeField('Time')}
          {noteField('Reason / notes', kind === 'disablement' || kind === 'fault', kind === 'fault' ? 'What the panel shows, what needs doing' : '')}
          {contractorBox}
        </>
      )}
    </ReportDrawerShell>
  );
}
