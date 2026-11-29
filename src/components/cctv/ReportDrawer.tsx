'use client';

// "Report a camera fault": the CCTV page's side panel for logging a camera
// offline, degraded or restored, or the daily check, and for editing any of
// those afterwards. Layout follows docs/design/cctv/ReportFault.dc.html.
//
// It only gathers the report. The page does the saving (and the photo
// uploads), so this stays free of Firestore and Storage.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';
import { stamp, toLocalInput } from '@/components/healthLog';
import { ReportDrawerShell, previewText } from '@/components/health/ReportDrawerShell';
import { ChipMultiSelect, ContractorBox, ToggleCardGroup, field, fieldLabel, textarea, type ToggleOption } from '@/components/health/kit';
import { MAX_BACKDATE_MS } from '@/lib/firePanel';
import {
  CCTV_HIT,
  FAULT_TYPES,
  PRIORITY_LABEL,
  cameraKey,
  cctvStateAt,
  knownCameras,
  knownContractors,
  type CctvEvent,
  type CctvEventType,
  type CctvPhoto,
  type CheckResult,
  type FaultPriority,
} from '@/lib/cctv';

export const MAX_PHOTOS = 6;

export interface ReportDraft {
  type: CctvEventType;
  at: number;
  camera: string;
  note: string;
  /** On a new restore: the open reports it clears. */
  restores?: string[];
  faultTypes: string[];
  priority: FaultPriority;
  contractorNotified: boolean;
  contractorName: string;
  jobReference: string;
  /** Photos already on the report that are being kept. */
  keptPhotos: CctvPhoto[];
  /** New photos to upload. */
  newFiles: File[];
  checkResult?: CheckResult;
}

export type DrawerMode = 'fault' | 'check';

type Status = 'down' | 'issue' | 'restored';

/** What a report's status may become when it's edited. A restore is tied to
 *  what it restored, so it stays a restore. */
const EDITABLE: Record<CctvEventType, Status[]> = { down: ['down', 'issue'], issue: ['down', 'issue'], restored: ['restored'], check: [] };

export function ReportDrawer({
  mode,
  editing,
  initialStatus,
  initialCamera,
  events,
  now,
  onClose,
  onSave,
}: {
  mode: DrawerMode;
  editing?: CctvEvent;
  initialStatus?: Status;
  initialCamera?: string;
  events: CctvEvent[];
  now: number;
  onClose: () => void;
  onSave: (draft: ReportDraft) => Promise<void>;
}) {
  const isCheck = editing ? editing.type === 'check' : mode === 'check';
  const [status, setStatus] = useState<Status | null>(
    editing && editing.type !== 'check' ? (editing.type as Status) : initialStatus ?? null
  );
  const [camera, setCamera] = useState(editing?.camera ?? initialCamera ?? '');
  const [types, setTypes] = useState<string[]>(editing?.faultTypes ?? []);
  const [when, setWhen] = useState(() => toLocalInput(editing?.at ?? now));
  const [priority, setPriority] = useState<FaultPriority>(editing?.priority ?? 'normal');
  const [note, setNote] = useState(editing?.note ?? '');
  const [notified, setNotified] = useState(!!editing?.contractorNotified);
  const [contractor, setContractor] = useState(editing?.contractorName ?? '');
  const [jobRef, setJobRef] = useState(editing?.jobReference ?? '');
  const [kept, setKept] = useState<CctvPhoto[]>(editing?.photos ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [checkResult, setCheckResult] = useState<CheckResult>(editing?.checkResult ?? 'ok');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const state = useMemo(() => cctvStateAt(events, now), [events, now]);
  const cameras = useMemo(() => {
    // Cameras with something open come first, as they're the likeliest picks.
    const open = state.cameras.map((c) => c.camera);
    return [...open, ...knownCameras(events).filter((n) => !open.some((o) => cameraKey(o) === cameraKey(n)))];
  }, [events, state.cameras]);
  const contractors = useMemo(() => knownContractors(events), [events]);

  const openFault = state.cameras.find((c) => c.key === cameraKey(camera) && !(editing && c.items.some((i) => i.id === editing.id) && c.items.length === 1));
  const restoreTarget = !editing && status === 'restored' ? state.cameras.find((c) => c.key === cameraKey(camera)) : undefined;
  const restoredItems = editing?.type === 'restored' ? events.filter((e) => editing.restores?.includes(e.id)) : [];
  const type: CctvEventType | null = isCheck ? 'check' : status;

  // The time box only holds minutes; an untouched one keeps the original to the second.
  const at = editing && when === toLocalInput(editing.at) ? editing.at : new Date(when).getTime();
  const whenValid = Number.isFinite(at) && at <= now + 60_000 && (!!editing || at >= now - MAX_BACKDATE_MS);

  // Previews of URLs for newly picked photos.
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const draft = (): ReportDraft | null =>
    type
      ? {
          type,
          at,
          camera: camera.trim(),
          note: note.trim(),
          ...(restoreTarget ? { restores: restoreTarget.items.map((i) => i.id) } : {}),
          faultTypes: type === 'down' || type === 'issue' ? types : [],
          priority: type === 'down' || type === 'issue' ? priority : 'normal',
          contractorNotified: !isCheck && notified,
          contractorName: isCheck ? '' : contractor.trim(),
          jobReference: isCheck ? '' : jobRef.trim(),
          keptPhotos: kept,
          newFiles: files,
          ...(isCheck ? { checkResult } : {}),
        }
      : null;

  const preview = useMemo(() => {
    if (!type || !whenValid) return null;
    if (type !== 'check' && type !== 'restored' && !camera.trim()) return null;
    if (type === 'restored' && !editing && !restoreTarget) return null;
    const probe: CctvEvent = editing
      ? { ...editing, type, at, camera: camera.trim() || editing.camera }
      : {
          id: '__draft__',
          teamId: '',
          type,
          at,
          points: 0,
          ...(type !== 'check' ? { camera: camera.trim() } : {}),
          ...(restoreTarget ? { restores: restoreTarget.items.map((i) => i.id) } : {}),
          createdAt: now,
          createdBy: '',
          createdByName: '',
        };
    const rest = editing ? events.filter((e) => e.id !== editing.id) : events;
    return { before: state.health, after: cctvStateAt([...rest, probe], Math.max(now, at)).health };
  }, [type, at, whenValid, camera, editing, restoreTarget, events, now, state.health]);

  const toggleType = (id: string) => setTypes((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const room = MAX_PHOTOS - kept.length - files.length;
    const picked = [...list].filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, room));
    if (list.length > picked.length) setError(`Up to ${MAX_PHOTOS} photos per report.`);
    setFiles((f) => [...f, ...picked]);
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (!isCheck && !camera.trim() && !(editing?.type === 'restored')) return setError('Pick a camera.');
    if (!type) return setError('Pick a status.');
    if (!whenValid) {
      return setError(editing ? "That time doesn't work: it can't be in the future." : "That time doesn't work: it can't be in the future or more than 7 days ago.");
    }
    if (!editing && type === 'restored' && !restoreTarget) return setError("This camera has no open fault to restore.");
    const cleared = restoreTarget ? restoreTarget.items : restoredItems;
    if (type === 'restored' && cleared.length && at < Math.max(...cleared.map((i) => i.at))) {
      return setError("It can't be restored before the fault was reported.");
    }
    if (editing && (editing.type === 'down' || editing.type === 'issue')) {
      const by = events.find((e) => e.type === 'restored' && e.restores?.includes(editing.id));
      if (by && at > by.at) return setError(`It was restored at ${stamp(by.at)}, so it can't have been noticed after that.`);
    }
    const d = draft();
    if (!d) return;
    setSaving(true);
    try {
      await onSave(d);
    } catch (e) {
      console.error('Could not save the CCTV report:', e);
      setError('That did not save. Check your connection and that the Firestore and Storage rules have been published.');
      setSaving(false);
    }
  };

  const title = editing ? (isCheck ? 'Edit daily check' : 'Edit camera report') : isCheck ? 'Log the daily check' : 'Report a camera fault';
  const subtitle = editing ? "Your changes are kept in the report's history." : 'Logged to the CCTV log and updates system health.';
  const allowed: Status[] = editing ? EDITABLE[editing.type] : ['down', 'issue', 'restored'];
  const statusOptions: ToggleOption<Status>[] = [
    { id: 'down', label: 'Offline', hint: `No picture · −${CCTV_HIT.down}`, tone: 'off' },
    { id: 'issue', label: 'Degraded', hint: `Partial · −${CCTV_HIT.issue}`, tone: 'deg' },
    { id: 'restored', label: 'Restored', hint: 'Back to normal', tone: 'ok' },
  ].map((o) => {
    const disabled = !allowed.includes(o.id as Status) || (!editing && o.id === 'restored' && state.cameras.length === 0);
    return { ...(o as ToggleOption<Status>), disabled, disabledHint: editing ? "Can't change to this" : 'Nothing open' };
  });
  const isFault = status === 'down' || status === 'issue';
  const sameText = openFault && isFault && !editing ? 'no change (already counted)' : 'no change';

  return (
    <ReportDrawerShell
      title={title}
      subtitle={subtitle}
      formId="cctv-report"
      onClose={onClose}
      onSubmit={submit}
      preview={previewText(preview, sameText)}
      saveLabel={editing ? 'Save changes' : isCheck ? 'Log check' : 'Save report'}
      saving={saving}
      error={error}
    >
      {!isCheck && (
        <div className="flex flex-col gap-2">
          <label htmlFor="cctv-cam" className={fieldLabel}>
            Camera
          </label>
          {editing?.type === 'restored' ? (
            <div className="flex h-11 items-center rounded-[8px] border border-cv-divider bg-cv-subtle px-3 text-[14px]">{editing.camera || 'Unnamed camera'}</div>
          ) : (
            <>
              <input
                id="cctv-cam"
                value={camera}
                onChange={(e) => setCamera(e.target.value)}
                list="cctv-cam-list"
                placeholder="Search or type a camera name"
                autoComplete="off"
                maxLength={80}
                className={field}
              />
              <datalist id="cctv-cam-list">
                {cameras.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </>
          )}
          {!editing && openFault && status !== 'restored' && (
            <p className="text-[12px] text-cv-deg-fg">This camera already has an open fault from {stamp(openFault.since)}. This report will update it.</p>
          )}
          {!editing && status === 'restored' && camera.trim() && !restoreTarget && <p className="text-[12px] text-cv-deg-fg">This camera has no open fault to restore.</p>}
          {!editing && status === 'restored' && restoreTarget && (
            <p className="text-[12px] text-cv-muted">
              Clears {restoreTarget.items.length === 1 ? 'its open report' : `its ${restoreTarget.items.length} open reports`}, open since {stamp(restoreTarget.since)}.
            </p>
          )}
          {editing?.type === 'restored' && restoredItems.length > 0 && (
            <p className="text-[12px] text-cv-muted">
              Cleared {restoredItems.length} report{restoredItems.length === 1 ? '' : 's'} from {stamp(Math.min(...restoredItems.map((i) => i.at)))}.
            </p>
          )}
        </div>
      )}

      {!isCheck && <ToggleCardGroup legend="Status" options={statusOptions} value={status} onChange={setStatus} />}

      {isCheck && (
        <ToggleCardGroup<CheckResult>
          legend="Result"
          columns={2}
          value={checkResult}
          onChange={setCheckResult}
          options={[
            { id: 'ok', label: 'All cameras recording', hint: 'Nothing to report', tone: 'ok' },
            { id: 'issues', label: 'Issues found', hint: 'Report each one as a fault', tone: 'deg' },
          ]}
        />
      )}

      {isFault && !isCheck && <ChipMultiSelect legend="What’s wrong?" sub="Pick all that apply" options={FAULT_TYPES} values={types} onToggle={toggleType} />}

      <div className={`grid gap-3 ${isFault ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        <div className="flex flex-col gap-2">
          <label htmlFor="cctv-when" className={fieldLabel}>
            {isCheck ? 'Checked at' : status === 'restored' ? 'Restored at' : 'First noticed'}
          </label>
          <input
            id="cctv-when"
            type="datetime-local"
            value={when}
            max={toLocalInput(now)}
            min={editing ? undefined : toLocalInput(now - MAX_BACKDATE_MS)}
            onChange={(e) => setWhen(e.target.value)}
            className={`${field} font-mono`}
          />
        </div>
        {isFault && !isCheck && (
          <div className="flex flex-col gap-2">
            <label htmlFor="cctv-pri" className={fieldLabel}>
              Priority
            </label>
            <select id="cctv-pri" value={priority} onChange={(e) => setPriority(e.target.value as FaultPriority)} className={field}>
              {(Object.keys(PRIORITY_LABEL) as FaultPriority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {isCheck && <p className="-mt-3 text-[12px] text-cv-muted">A check counts for the day of this time.</p>}

      <div className="flex flex-col gap-2">
        <label htmlFor="cctv-note" className={fieldLabel}>
          Notes
        </label>
        <textarea
          id="cctv-note"
          rows={3}
          value={note}
          maxLength={600}
          onChange={(e) => setNote(e.target.value)}
          placeholder={isCheck ? 'Anything to note from the check' : status === 'restored' ? 'What fixed it' : 'What you can see on the monitor'}
          className={textarea}
        />
      </div>

      {!isCheck && (
        <ContractorBox
          idPrefix="cctv"
          placeholder="CCTV contractor"
          value={{ notified, name: contractor, jobRef }}
          onChange={(v) => {
            setNotified(v.notified);
            setContractor(v.name);
            setJobRef(v.jobRef);
          }}
          suggestions={contractors}
        />
      )}

      {!isCheck && (
        <div className="flex flex-col gap-2">
          {(kept.length > 0 || files.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {kept.map((p) => (
                <PhotoThumb key={p.path} src={p.url} name={p.name} onRemove={() => setKept((k) => k.filter((x) => x.path !== p.path))} />
              ))}
              {files.map((f, i) => (
                <PhotoThumb key={`${f.name}-${i}`} src={previews[i]} name={f.name} onRemove={() => setFiles((fs) => fs.filter((_, j) => j !== i))} />
              ))}
            </div>
          )}
          {kept.length + files.length < MAX_PHOTOS && (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addFiles(e.dataTransfer.files);
              }}
              className="relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-cv-dashed p-[18px] text-center text-[13px] text-cv-muted transition-colors focus-within:border-cv-text hover:border-cv-muted"
            >
              {kept.length + files.length ? <ImagePlus className="h-5 w-5" aria-hidden /> : <Camera className="h-5 w-5" aria-hidden />}
              <span>
                <span className="font-[600] text-cv-text">Add a still or photo</span> — monitor screenshot, damage, obstruction
              </span>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
                className="absolute h-px w-px opacity-0"
              />
            </label>
          )}
        </div>
      )}
    </ReportDrawerShell>
  );
}

function PhotoThumb({ src, name, onRemove }: { src: string; name?: string; onRemove: () => void }) {
  return (
    <div className="relative h-20 w-20 overflow-hidden rounded-[8px] border border-cv-border bg-cv-subtle">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={name ?? 'Photo'} className="h-full w-full object-cover" />
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${name ?? 'photo'}`}
        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-[6px] bg-cv-text/80 text-white hover:bg-cv-text"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
