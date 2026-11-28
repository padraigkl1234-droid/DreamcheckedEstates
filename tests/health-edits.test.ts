// The shared edit helpers (src/lib/healthEdits.ts) behind editing a Fire Panel
// or CCTV report: who may edit, and how an edit is described in the history.

import { describe, expect, it } from 'vitest';
import { canEditEvent, describeChanges, editHistoryText, editSummary } from '@/lib/healthEdits';

const stamp = (ms: number) => `t${ms}`;

describe('who can edit', () => {
  it('the filer (if not a viewer) and commanders', () => {
    const e = { createdBy: 'me' };
    expect(canEditEvent(e, 'me', false, true)).toBe(true);
    expect(canEditEvent(e, 'me', false, false)).toBe(false); // a viewer
    expect(canEditEvent(e, 'other', false, true)).toBe(false);
    expect(canEditEvent(e, 'other', true, true)).toBe(true);
    expect(canEditEvent(e, undefined, false, true)).toBe(false);
  });
});

describe('describing an edit', () => {
  it('lists only what changed, with before and after', () => {
    expect(
      describeChanges([
        { label: 'Type', before: 'Fault', after: 'Fire' },
        { label: 'Zone', before: 'Zone 3', after: 'Zone 3' },
        { label: 'Notes', before: 'toaster', after: 'toaster in the green room', quoted: true },
      ])
    ).toEqual(['Type: Fault → Fire', 'Notes: "toaster" → "toaster in the green room"']);
  });

  it('shows an added or cleared value as (none), and ignores whitespace-only changes', () => {
    expect(describeChanges([{ label: 'Zone', before: undefined, after: 'Gate' }])).toEqual(['Zone: (none) → Gate']);
    expect(describeChanges([{ label: 'Notes', before: 'x', after: '', quoted: true }])).toEqual(['Notes: "x" → (none)']);
    expect(describeChanges([{ label: 'Zone', before: 'Gate ', after: 'Gate' }])).toEqual([]);
  });

  it('summarises for a log line and spells out in full for Excel', () => {
    const edits = [
      { at: 1, by: 'a', byName: 'Cary', changes: ['Type: Fault → Fire'] },
      { at: 2, by: 'b', byName: 'Padraig', changes: ['Zone: (none) → Gate', 'Notes: (none) → "x"'] },
    ];
    expect(editSummary(undefined, stamp)).toBeNull();
    expect(editSummary(edits.slice(0, 1), stamp)).toBe('Edited · last by Cary, t1');
    expect(editSummary(edits, stamp)).toBe('Edited 2× · last by Padraig, t2');
    expect(editHistoryText(edits, stamp)).toBe('t1, Cary: Type: Fault → Fire\nt2, Padraig: Zone: (none) → Gate; Notes: (none) → "x"');
  });
});
