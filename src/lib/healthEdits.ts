// Editing a report on the Fire Panel or CCTV log after it was filed.
//
// Both logs are safety records, so an edit never quietly overwrites what was
// there. Each one appends an EditRecord to the report saying who changed it,
// when, and what each changed field was before and after; the log shows that
// history and the exports carry it. The Firestore rules only let the history
// grow — nobody can rewrite or drop an earlier entry.

export interface EditRecord {
  at: number;
  by: string;
  byName: string;
  /** One line per changed field, e.g. "Time: Fri 27 Nov, 18:34 → Fri 27 Nov, 17:50". */
  changes: string[];
}

/** Who may edit: whoever filed it (unless they're a viewer), or a commander. */
export function canEditEvent(
  e: { createdBy: string },
  uid: string | undefined,
  isCommander: boolean,
  canLog: boolean
): boolean {
  if (isCommander) return true;
  return canLog && !!uid && e.createdBy === uid;
}

export interface FieldChange {
  label: string;
  before: string | undefined;
  after: string | undefined;
  /** Notes can be long; their old wording is kept in full but quoted. */
  quoted?: boolean;
}

/** The lines for an EditRecord: only the fields that actually changed. */
export function describeChanges(fields: FieldChange[]): string[] {
  const shown = (v: string | undefined, quoted?: boolean) => {
    const t = (v ?? '').trim();
    if (!t) return '(none)';
    return quoted ? `"${t}"` : t;
  };
  return fields
    .filter((f) => (f.before ?? '').trim() !== (f.after ?? '').trim())
    .map((f) => `${f.label}: ${shown(f.before, f.quoted)} → ${shown(f.after, f.quoted)}`);
}

/** A short line for a log row or an export: "Edited 2× · last by Padraig Lyons, Sat 28 Nov, 14:20". */
export function editSummary(edits: EditRecord[] | undefined, stamp: (ms: number) => string): string | null {
  if (!edits?.length) return null;
  const last = edits[edits.length - 1];
  return `Edited${edits.length > 1 ? ` ${edits.length}×` : ''} · last by ${last.byName}, ${stamp(last.at)}`;
}

/** The whole history as plain text, oldest first, for the Excel export. */
export function editHistoryText(edits: EditRecord[] | undefined, stamp: (ms: number) => string): string {
  return (edits ?? []).map((e) => `${stamp(e.at)}, ${e.byName}: ${e.changes.join('; ')}`).join('\n');
}
