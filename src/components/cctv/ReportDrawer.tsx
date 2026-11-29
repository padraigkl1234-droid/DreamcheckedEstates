'use client';

// "Report a camera fault": the CCTV page's side panel for logging a camera
// offline, degraded or restored, or the daily check, and for editing any of
// those afterwards. Layout follows docs/design/cctv/ReportFault.dc.html.
//
// It only gathers the report. The page does the saving (and the photo
// uploads), so this stays free of Firestore and Storage.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import { SheetOverlay, SheetPortal } from '@/components/ui/sheet';
import { stamp, toLocalInput } from '@/components/healthLog';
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

const STATUS_CARDS: { id: Status; label: string; hint: string; on: string }[] = [
  { id: 'down', label: 'Offline', hint: `No picture · −${CCTV_HIT.down}`, on: 'border-[1.5px] border-cv-off-fg bg-cv-off-bg text-cv-off-fg' },
  { id: 'issue', label: 'Degraded', hint: `Partial · −${CCTV_HIT.issue}`, on: 'border-[1.5px] border-cv-deg-fg bg-cv-deg-bg text-cv-deg-fg' },
  { id: 'restored', label: 'Restored', hint: 'Back to normal', on: 'border-[1.5px] border-cv-ok-fg bg-cv-ok-bg text-cv-ok-fg' },
];

/** What a report's status may become when it's edited. A restore is tied to
 *  what it restored, so it stays a restore. */
const EDITABLE: Record<CctvEventType, Status[]> = { down: ['down', 'issue'], issue: ['down', 'issue'], restored: ['restored'], check: [] };

const field = 'h-11 w-full rounded-[8px] border border-cv-control bg-cv-surface px-3 text-[14px] text-cv-text outline-none transition-colors placeholder:text-cv-muted focus:border-cv-text';
const label = 'text-[13px] font-[600] text-cv-text';

export function ReportDrawer({
  open,
  mode,
  editing,
  initialStatus,
  initialCamera,
  events,
  now,
  onClose,
  onSave,
}: {
  open: boolean;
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

  let impact: React.ReactNode = '—';
  if (preview) {
    impact =
      preview.before === preview.after ? (
        openFault && (type === 'down' || type === 'issue') && !editing ? 'no change (already counted)' : 'no change'
      ) : (
        `${preview.before}% → ${preview.after}%`
      );
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetPortal>
        <SheetOverlay className="bg-cv-text/30" />
        <DialogPrimitive.Content
          className="fixed inset-y-0 right-0 z-50 flex h-full w-full flex-col border-l border-cv-border bg-cv-surface font-sans text-cv-text transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-[560px]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="flex items-start justify-between gap-4 border-b border-cv-divider px-7 pb-5 pt-6 max-sm:px-4 max-sm:pt-[calc(1rem+env(safe-area-inset-top))]">
            <div className="flex flex-col gap-1">
              <DialogPrimitive.Title className="m-0 text-[20px] font-[600] tracking-[-0.01em]">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-[13px] text-cv-muted">{subtitle}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              aria-label="Close"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border border-cv-border bg-cv-surface text-cv-muted hover:text-cv-text"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>

          <form id="cctv-report" onSubmit={submit} className="flex flex-1 flex-col gap-[22px] overflow-y-auto px-7 py-6 max-sm:px-4">
            {!isCheck && (
              <div className="flex flex-col gap-2">
                <label htmlFor="cctv-cam" className={label}>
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
                  <p className="text-[12px] text-cv-deg-fg">
                    This camera already has an open fault from {stamp(openFault.since)}. This report will update it.
                  </p>
                )}
                {!editing && status === 'restored' && camera.trim() && !restoreTarget && (
                  <p className="text-[12px] text-cv-deg-fg">This camera has no open fault to restore.</p>
                )}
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

            {!isCheck && (
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className={`${label} mb-2 p-0`}>Status</legend>
                <div className="grid grid-cols-3 gap-2">
                  {STATUS_CARDS.map((s) => {
                    const on = status === s.id;
                    const disabled = !allowed.includes(s.id) || (!editing && s.id === 'restored' && state.cameras.length === 0);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={on}
                        disabled={disabled}
                        onClick={() => setStatus(s.id)}
                        className={`flex min-h-16 flex-col items-start gap-0.5 rounded-[8px] px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          on ? s.on : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
                        }`}
                      >
                        <span className="text-[14px] font-[600]">{s.label}</span>
                        <span className="text-[12px] opacity-80">{disabled && !on ? (editing ? "Can't change to this" : 'Nothing open') : s.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {isCheck && (
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className={`${label} mb-2 p-0`}>Result</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'ok', label: 'All cameras recording', hint: 'Nothing to report', on: 'border-[1.5px] border-cv-ok-fg bg-cv-ok-bg text-cv-ok-fg' },
                      { id: 'issues', label: 'Issues found', hint: 'Report each one as a fault', on: 'border-[1.5px] border-cv-deg-fg bg-cv-deg-bg text-cv-deg-fg' },
                    ] as const
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={checkResult === r.id}
                      onClick={() => setCheckResult(r.id)}
                      className={`flex min-h-16 flex-col items-start gap-0.5 rounded-[8px] px-3 py-2.5 text-left transition-colors ${
                        checkResult === r.id ? r.on : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
                      }`}
                    >
                      <span className="text-[14px] font-[600]">{r.label}</span>
                      <span className="text-[12px] opacity-80">{r.hint}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {(status === 'down' || status === 'issue') && !isCheck && (
              <fieldset className="m-0 border-0 p-0">
                <legend className={`${label} mb-2 p-0`}>
                  What&rsquo;s wrong? <span className="font-[400] text-cv-muted">Pick all that apply</span>
                </legend>
                <div className="flex flex-wrap gap-2">
                  {FAULT_TYPES.map((t) => {
                    const on = types.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleType(t.id)}
                        className={`h-9 rounded-full px-3 text-[13px] font-[500] transition-colors ${
                          on ? 'border border-cv-text bg-cv-text text-white' : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <div className={`grid gap-3 ${status === 'down' || status === 'issue' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div className="flex flex-col gap-2">
                <label htmlFor="cctv-when" className={label}>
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
              {(status === 'down' || status === 'issue') && !isCheck && (
                <div className="flex flex-col gap-2">
                  <label htmlFor="cctv-pri" className={label}>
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
              <label htmlFor="cctv-note" className={label}>
                Notes
              </label>
              <textarea
                id="cctv-note"
                rows={3}
                value={note}
                maxLength={600}
                onChange={(e) => setNote(e.target.value)}
                placeholder={isCheck ? 'Anything to note from the check' : status === 'restored' ? 'What fixed it' : 'What you can see on the monitor'}
                className="resize-y rounded-[8px] border border-cv-control bg-cv-surface px-3 py-2.5 text-[14px] leading-5 text-cv-text outline-none placeholder:text-cv-muted focus:border-cv-text"
              />
            </div>

            {!isCheck && (
              <div className="flex flex-col gap-2.5 rounded-[10px] border border-cv-border bg-cv-subtle p-4">
                <label className="flex min-h-6 items-center gap-2.5 text-[14px] font-[500]">
                  <input type="checkbox" checked={notified} onChange={(e) => setNotified(e.target.checked)} className="m-0 h-[18px] w-[18px] accent-[#16181D]" />
                  Contractor notified
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="cctv-ctr" className="text-[12px] font-[500] text-cv-muted">
                      Contractor
                    </label>
                    <input
                      id="cctv-ctr"
                      value={contractor}
                      onChange={(e) => setContractor(e.target.value)}
                      list="cctv-ctr-list"
                      placeholder="CCTV contractor"
                      maxLength={120}
                      className="h-10 rounded-[8px] border border-cv-control bg-cv-surface px-2.5 text-[14px] outline-none placeholder:text-cv-muted focus:border-cv-text"
                    />
                    <datalist id="cctv-ctr-list">
                      {contractors.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="cctv-ref" className="text-[12px] font-[500] text-cv-muted">
                      Job reference
                    </label>
                    <input
                      id="cctv-ref"
                      value={jobRef}
                      onChange={(e) => setJobRef(e.target.value)}
                      placeholder="Optional"
                      maxLength={60}
                      className="h-10 rounded-[8px] border border-cv-control bg-cv-surface px-2.5 font-mono text-[14px] outline-none placeholder:font-sans placeholder:text-cv-muted focus:border-cv-text"
                    />
                  </div>
                </div>
              </div>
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
                    className="relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-cv-dashed p-[18px] text-center text-[13px] text-cv-muted transition-colors hover:border-cv-muted focus-within:border-cv-text"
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

            {error && (
              <p role="alert" className="text-[13px] font-[500] text-cv-off-fg">
                {error}
              </p>
            )}
          </form>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cv-divider bg-cv-surface px-7 py-4 max-sm:px-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="text-[13px] text-cv-muted" aria-live="polite">
              Health <span className="font-mono text-cv-text">{impact}</span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="h-11 rounded-[8px] border border-cv-control bg-cv-surface px-4 text-[14px] font-[500] text-cv-text hover:border-cv-muted">
                Cancel
              </button>
              <button
                type="submit"
                form="cctv-report"
                disabled={saving}
                className="flex h-11 items-center gap-2 rounded-[8px] border border-cv-text bg-cv-text px-[18px] text-[14px] font-[500] text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {editing ? 'Save changes' : isCheck ? 'Log check' : 'Save report'}
              </button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </SheetPortal>
    </DialogPrimitive.Root>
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
