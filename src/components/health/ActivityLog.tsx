'use client';

// The activity log card shared by the CCTV and Fire Panel pages: a period
// select, an Export menu, filter chips with counts, and the table. The page
// turns its own log lines into ActivityRows; everything else is here.

import React, { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2, Pencil, Trash2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EditHistory, stamp } from '@/components/healthLog';
import type { EditRecord } from '@/lib/healthEdits';
import { LOG_RANGES, type LogRange } from '@/lib/firePanel';
import { HealthChange, StatusTag, btnSmall, card, hhmm, shortDate, th, type Tone } from './kit';

export const LOG_PERIODS: LogRange[] = ['7d', '30d', 'all'];

export interface ActivityRow {
  key: string;
  at: number;
  tone: Tone;
  typeLabel: string;
  /** Camera or zone, in bold. */
  place: string;
  /** Short structured details, muted. */
  meta?: string;
  note?: string;
  /** Anything else under the note (photos, say). */
  extra?: React.ReactNode;
  edits?: EditRecord[];
  by: string;
  /** When it was typed in, if well after it happened. */
  loggedAt?: number;
  before: number;
  after: number;
  /** Present when the viewer may edit / remove it. */
  onEdit?: () => void;
  onDelete?: () => void;
  /** The delete button's tooltip while not confirming. */
  deleteTitle?: string;
}

export interface Chip<F extends string> {
  id: F;
  label: string;
  count: number;
}

export function ActivityLog<F extends string>({
  placeLabel,
  range,
  onRange,
  chips,
  filter,
  onFilter,
  rows,
  totalEver,
  onExport,
  exporting,
}: {
  /** "Camera" or "Zone": the column reads "{placeLabel} & note". */
  placeLabel: string;
  range: LogRange;
  onRange: (r: LogRange) => void;
  chips: Chip<F>[];
  filter: F;
  onFilter: (f: F) => void;
  rows: ActivityRow[];
  /** How many lines the log has at all, for the empty message. */
  totalEver: number;
  onExport: (kind: 'xlsx' | 'pdf') => void;
  exporting: 'xlsx' | 'pdf' | null;
}) {
  const [shown, setShown] = useState(40);
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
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
                onRange(e.target.value as LogRange);
                setShown(40);
              }}
              className="cursor-pointer border-0 bg-transparent font-[500] text-cv-text outline-none"
            >
              {LOG_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {LOG_RANGES.find((r) => r.key === p)?.label}
                </option>
              ))}
            </select>
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className={btnSmall} disabled={!!exporting || rows.length === 0} title={rows.length === 0 ? 'Nothing in this view to export' : undefined}>
                {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Download className="h-3.5 w-3.5" aria-hidden />}
                Export
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => onExport('xlsx')} className="cursor-pointer gap-2">
                <FileSpreadsheet className="h-4 w-4" /> Excel (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onExport('pdf')} className="cursor-pointer gap-2">
                <FileText className="h-4 w-4" /> PDF
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div role="group" aria-label="Filter log" className="flex flex-wrap gap-2 border-b border-cv-divider px-5 py-3.5">
        {chips.map((c) => {
          const on = filter === c.id;
          return (
            <button
              key={c.id}
              aria-pressed={on}
              onClick={() => {
                onFilter(c.id);
                setShown(40);
              }}
              className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-[500] transition-colors ${
                on ? 'border border-cv-text bg-cv-text text-white' : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
              }`}
            >
              {c.label} <span className="font-mono opacity-70">{c.count}</span>
            </button>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-10 text-center text-[14px] text-cv-muted">{totalEver === 0 ? 'Nothing logged yet.' : 'No entries of this type in the selected period.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[14px]">
            <thead>
              <tr>
                <th className={`${th} w-[130px] pl-5`}>Time</th>
                <th className={`${th} w-[130px]`}>Type</th>
                <th className={th}>{placeLabel} &amp; note</th>
                <th className={`${th} w-[140px]`}>Logged by</th>
                <th className={`${th} w-[130px] text-right`}>Health</th>
                <th className={`${th} relative w-[96px] pr-5`}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((r) => {
                const isConfirming = confirming === r.key;
                return (
                  <tr key={r.key} className="border-t border-cv-divider align-top">
                    <td className="whitespace-nowrap py-3.5 pl-5 pr-3">
                      <div className="font-mono font-[500]">{hhmm(r.at)}</div>
                      <div className="mt-0.5 text-[12px] text-cv-muted">{shortDate(r.at)}</div>
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusTag tone={r.tone}>{r.typeLabel}</StatusTag>
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="font-[600]">{r.place}</div>
                      {r.meta && <div className="mt-0.5 text-[12px] text-cv-muted">{r.meta}</div>}
                      {r.note && <div className="mt-0.5 whitespace-pre-wrap text-cv-text-2">{r.note}</div>}
                      {r.extra}
                      <EditHistory edits={r.edits} />
                    </td>
                    <td className={`px-3 py-3.5 ${r.by === 'Automatic' ? 'text-cv-muted' : 'text-cv-text-2'}`}>
                      {r.by}
                      {r.loggedAt && <div className="mt-0.5 text-[12px] text-cv-muted">logged {stamp(r.loggedAt)}</div>}
                    </td>
                    <td className="px-3 py-3.5">
                      <HealthChange before={r.before} after={r.after} />
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 pr-5 text-right">
                      {r.onEdit && (
                        <button
                          onClick={r.onEdit}
                          aria-label="Edit entry"
                          title="Edit entry"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-cv-muted transition-colors hover:bg-cv-text/[0.05] hover:text-cv-text"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {r.onDelete && (
                        <button
                          onClick={() => {
                            if (isConfirming) {
                              setConfirming(null);
                              r.onDelete?.();
                            } else setConfirming(r.key);
                          }}
                          onMouseLeave={() => setConfirming((c) => (c === r.key ? null : c))}
                          aria-label={isConfirming ? 'Confirm: remove entry' : 'Remove entry'}
                          title={isConfirming ? 'Click again to remove' : r.deleteTitle ?? 'Remove entry'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-[8px] transition-colors ${
                            isConfirming ? 'bg-cv-off-fg text-white' : 'text-cv-muted hover:bg-cv-off-bg hover:text-cv-off-fg'
                          }`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > shown && (
            <div className="border-t border-cv-divider px-5 py-3 text-center">
              <button onClick={() => setShown((s) => s + 40)} className="text-[14px] font-[500] text-cv-text hover:underline">
                Show older
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
