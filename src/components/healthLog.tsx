'use client';

// Pieces shared by the "health" pages — the Fire Panel and CCTV. Each keeps
// its own rules for what moves health; these are the parts that look and
// behave the same on both, kept in one place so the two can't drift apart.

import React from 'react';
import { editSummary, type EditRecord } from '@/lib/healthEdits';

/** 'YYYY-MM-DDTHH:mm' in local time, for a datetime-local input. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function stamp(ms: number): string {
  return new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Under a log row: who last edited it, with the full history behind a toggle. */
export function EditHistory({ edits }: { edits?: EditRecord[] }) {
  const [open, setOpen] = React.useState(false);
  if (!edits?.length) return null;
  return (
    <div className="mt-1">
      <button onClick={() => setOpen((o) => !o)} className="text-left text-[12px] text-ink-dim underline decoration-dotted underline-offset-2 hover:text-ink" aria-expanded={open}>
        {editSummary(edits, stamp)}
      </button>
      {open && (
        <ol className="mt-1.5 space-y-1.5 border-l-2 border-line pl-3">
          {[...edits].reverse().map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-[12px] text-ink-muted">
              <span className="font-medium text-ink">{e.byName}</span> · {stamp(e.at)}
              <ul className="mt-0.5">
                {e.changes.map((c, j) => (
                  <li key={j} className="break-words">
                    {c}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
