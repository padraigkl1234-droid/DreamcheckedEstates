'use client';

// The building blocks shared by the CCTV and Fire Panel pages
// (docs/design/cctv, docs/design/fire-panel). Each page passes only its own
// types, tones, columns and wording; the look lives here, once.

import React from 'react';
import type { HealthBand } from '@/lib/firePanel';

// ---- Tones ----------------------------------------------------------------

/** Every status colour pair the two pages use. Always shown with a text label. */
export type Tone = 'off' | 'deg' | 'ok' | 'chk' | 'flt' | 'dis' | 'tst' | 'neutral';

export const TONE_TAG: Record<Tone, string> = {
  off: 'bg-cv-off-bg text-cv-off-fg',
  deg: 'bg-cv-deg-bg text-cv-deg-fg',
  ok: 'bg-cv-ok-bg text-cv-ok-fg',
  chk: 'bg-cv-chk-bg text-cv-chk-fg',
  flt: 'bg-cv-flt-bg text-cv-flt-fg',
  dis: 'bg-cv-dis-bg text-cv-dis-fg',
  tst: 'bg-cv-tst-bg text-cv-tst-fg',
  neutral: 'bg-cv-pill text-cv-text',
};
/** A pressed toggle card in a tone. */
export const TONE_CARD: Record<Tone, string> = {
  off: 'border-[1.5px] border-cv-off-fg bg-cv-off-bg text-cv-off-fg',
  deg: 'border-[1.5px] border-cv-deg-fg bg-cv-deg-bg text-cv-deg-fg',
  ok: 'border-[1.5px] border-cv-ok-fg bg-cv-ok-bg text-cv-ok-fg',
  chk: 'border-[1.5px] border-cv-chk-fg bg-cv-chk-bg text-cv-chk-fg',
  flt: 'border-[1.5px] border-cv-flt-fg bg-cv-flt-bg text-cv-flt-fg',
  dis: 'border-[1.5px] border-cv-dis-fg bg-cv-dis-bg text-cv-dis-fg',
  tst: 'border-[1.5px] border-cv-tst-fg bg-cv-tst-bg text-cv-tst-fg',
  neutral: 'border-[1.5px] border-cv-text bg-cv-pill text-cv-text',
};
export const TONE_TEXT: Record<Tone, string> = {
  off: 'text-cv-off-fg',
  deg: 'text-cv-deg-fg',
  ok: 'text-cv-ok-fg',
  chk: 'text-cv-chk-fg',
  flt: 'text-cv-flt-fg',
  dis: 'text-cv-dis-fg',
  tst: 'text-cv-tst-fg',
  neutral: 'text-cv-text',
};
export const TONE_DOT: Partial<Record<Tone, string>> = {
  off: 'bg-cv-off-dot',
  deg: 'bg-cv-deg-dot',
  ok: 'bg-cv-ok-dot',
  flt: 'bg-cv-flt-dot',
  dis: 'bg-cv-dis-dot',
};

/** The tag colour for a health band. */
export const BAND_TONE: Record<HealthBand, Tone> = { healthy: 'ok', attention: 'deg', poor: 'off', critical: 'off' };

// ---- Shared class strings --------------------------------------------------

export const card = 'rounded-[12px] border border-cv-border bg-cv-surface';
export const btnPrimary =
  'flex h-11 items-center justify-center gap-2 rounded-[8px] border border-cv-text bg-cv-text px-[18px] text-[14px] font-[500] text-white transition-opacity hover:opacity-90 disabled:opacity-50';
export const btnSecondary =
  'flex h-11 items-center justify-center gap-2 rounded-[8px] border border-cv-control bg-cv-surface px-4 text-[14px] font-[500] text-cv-text transition-colors hover:border-cv-muted disabled:opacity-50';
export const btnSmall =
  'flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-cv-control bg-cv-surface px-3 text-[13px] font-[500] text-cv-text transition-colors hover:border-cv-muted disabled:cursor-not-allowed disabled:opacity-50';
export const th = 'px-3 py-2.5 text-left text-[12px] font-[500] text-cv-muted';
export const field =
  'h-11 w-full rounded-[8px] border border-cv-control bg-cv-surface px-3 text-[14px] text-cv-text outline-none transition-colors placeholder:text-cv-muted focus:border-cv-text';
export const fieldSmall =
  'h-10 w-full rounded-[8px] border border-cv-control bg-cv-surface px-2.5 text-[14px] text-cv-text outline-none placeholder:text-cv-muted focus:border-cv-text';
export const fieldLabel = 'text-[13px] font-[600] text-cv-text';
export const textarea =
  'resize-y rounded-[8px] border border-cv-control bg-cv-surface px-3 py-2.5 text-[14px] leading-5 text-cv-text outline-none placeholder:text-cv-muted focus:border-cv-text';

export const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** A span of time as "45m", "19h 52m" or "2d 4h". */
export function formatSpan(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// ---- Pieces ------------------------------------------------------------------

export function StatusTag({ tone, children, round, dot }: { tone: Tone; children: React.ReactNode; round?: boolean; dot?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap px-2 py-[3px] text-[12px] font-[600] leading-4 ${round ? 'rounded-full' : 'rounded-[6px]'} ${TONE_TAG[tone]}`}
    >
      {dot && TONE_DOT[tone] && <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${TONE_DOT[tone]}`} />}
      {children}
    </span>
  );
}

/** Health before → after, with the change underneath. */
export function HealthChange({ before, after }: { before: number; after: number }) {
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

export function PageShell({ children }: { children: React.ReactNode }) {
  return <main className="min-h-[calc(100vh-var(--chrome-h))] bg-cv-bg font-sans text-cv-text">{children}</main>;
}

export function PageBody({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-6 pb-16 pt-10 max-sm:px-4 max-sm:pt-6">{children}</div>;
}

export function PageHeader({
  crumbs,
  title,
  status,
  actions,
}: {
  crumbs: string[];
  title: string;
  /** The line under the title. */
  status: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] font-[500] text-cv-muted">
          {crumbs.map((c, i) => (
            <React.Fragment key={c}>
              {i > 0 && <span aria-hidden>/</span>}
              <span>{c}</span>
            </React.Fragment>
          ))}
        </nav>
        <h1 className="m-0 text-[30px] font-[600] leading-9 tracking-[-0.02em]">{title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-cv-muted">{status}</div>
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </header>
  );
}

/** "Live status · updated 15:01", with a green dot, or "Not connected". */
export function LiveLine({ updatedAt, error, children }: { updatedAt: number | null; error?: boolean; children?: React.ReactNode }) {
  return (
    <>
      <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${error ? 'bg-cv-off-dot' : 'bg-cv-ok-dot'}`} />
      {error ? (
        <span>Not connected</span>
      ) : (
        <span>
          {children ?? 'Live status'} · updated <span className="font-mono">{updatedAt ? hhmm(updatedAt) : '--:--'}</span>
        </span>
      )}
    </>
  );
}

export function KpiStrip({ label, min = 220, children }: { label: string; min?: number; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="grid gap-3 max-sm:!grid-cols-2" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))` }}>
      {children}
    </section>
  );
}

export function KpiTile({
  label,
  dot,
  dotRound,
  value,
  badge,
  valueClass = '',
  mono = true,
  extra,
  foot,
  wide,
}: {
  label: string;
  dot?: Tone;
  dotRound?: boolean;
  value: React.ReactNode;
  /** A tag beside the value. */
  badge?: React.ReactNode;
  valueClass?: string;
  mono?: boolean;
  /** Under the value, before the footnote (a progress bar, say). */
  extra?: React.ReactNode;
  foot: React.ReactNode;
  /** Takes the full row on a phone. */
  wide?: boolean;
}) {
  return (
    <div className={`${card} flex min-w-0 flex-col gap-2.5 px-5 py-[18px] ${wide ? 'max-sm:col-span-2' : ''}`}>
      <div className="flex items-center gap-2 text-[13px] font-[500] text-cv-muted">
        {dot && TONE_DOT[dot] && <span aria-hidden className={`h-2 w-2 ${dotRound ? 'rounded-full' : 'rounded-[2px]'} ${TONE_DOT[dot]}`} />}
        {label}
      </div>
      <div className="flex items-baseline gap-2.5">
        <span className={`text-[32px] font-[600] leading-9 tracking-[-0.02em] ${mono ? 'font-mono' : ''} ${valueClass}`}>{value}</span>
        {badge}
      </div>
      {extra}
      <div className="text-[12px] text-cv-muted">{foot}</div>
    </div>
  );
}

export function HealthBarLine({ health }: { health: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-cv-divider" role="progressbar" aria-valuenow={health} aria-valuemin={0} aria-valuemax={100} aria-label="Health">
      <div className="h-full rounded-full bg-cv-text transition-[width]" style={{ width: `${health}%` }} />
    </div>
  );
}

/** "Down 13 pts this week". */
export const weekMoveText = (move: number) => (move === 0 ? 'No change this week' : `${move < 0 ? 'Down' : 'Up'} ${Math.abs(move)} pts this week`);

/** The left / right columns under the KPIs; they stack on a phone. */
export function TwoColumns({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-6">{left}</div>
      <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-6">{right}</div>
    </div>
  );
}

/** A card with a header (title, count pill, a note on the right) and a body. */
export function ItemsCard({
  id,
  title,
  count,
  aside,
  empty,
  footer,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  aside?: React.ReactNode;
  /** Shown instead of the body when set. */
  empty?: string | null;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`${card} min-w-0 overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cv-divider px-5 py-[18px]">
        <div className="flex items-center gap-2.5">
          <h2 id={id} className="m-0 text-[16px] font-[600]">
            {title}
          </h2>
          {count !== undefined && <span className="rounded-full bg-cv-pill px-2 py-0.5 font-mono text-[12px] font-[600]">{count}</span>}
        </div>
        {aside && <div className="text-[13px] text-cv-muted">{aside}</div>}
      </div>
      {empty ? <p className="px-5 py-10 text-center text-[14px] text-cv-muted">{empty}</p> : children}
      {!empty && footer}
    </section>
  );
}

/** The horizontally scrolling table inside an ItemsCard. */
export function ItemsTable({ minWidth, head, children }: { minWidth: number; head: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[14px]" style={{ minWidth }}>
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A plain card with a title and a tag: today's check, the weekly test. */
export function CheckCard({ id, title, tag, children }: { id: string; title: string; tag: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3.5 p-5`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-[16px] font-[600]">
          {title}
        </h2>
        {tag}
      </div>
      {children}
    </section>
  );
}

export function SideCard({ id, title, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3 p-5`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-[16px] font-[600]">
          {title}
        </h2>
        {aside && <span className="font-mono text-[12px] text-cv-muted">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

// ---- Form pieces ---------------------------------------------------------------

export interface ToggleOption<T extends string> {
  id: T;
  label: string;
  hint: string;
  tone: Tone;
  disabled?: boolean;
  /** Shown in place of the hint while disabled. */
  disabledHint?: string;
}

/** Large pressable cards, one selected at a time. */
export function ToggleCardGroup<T extends string>({
  legend,
  options,
  value,
  onChange,
  columns = 3,
}: {
  legend: string;
  options: ToggleOption<T>[];
  value: T | null;
  onChange: (v: T) => void;
  columns?: 2 | 3;
}) {
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className={`${fieldLabel} mb-2 p-0`}>{legend}</legend>
      <div className={`grid gap-2 ${columns === 3 ? 'grid-cols-3 max-[359px]:grid-cols-2' : 'grid-cols-2'}`}>
        {options.map((o) => {
          const on = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={on}
              disabled={o.disabled}
              onClick={() => onChange(o.id)}
              className={`flex min-h-16 flex-col items-start gap-0.5 rounded-[8px] px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                on ? TONE_CARD[o.tone] : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
              }`}
            >
              <span className="text-[14px] font-[600]">{o.label}</span>
              <span className="text-[12px] opacity-80">{o.disabled && !on && o.disabledHint ? o.disabledHint : o.hint}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Pill chips, any number selected. */
export function ChipMultiSelect({
  legend,
  sub,
  options,
  values,
  onToggle,
  bare,
}: {
  legend?: string;
  sub?: string;
  options: { id: string; label: string }[];
  values: string[];
  onToggle: (id: string) => void;
  /** No fieldset legend (the caller labels it). */
  bare?: boolean;
}) {
  const chips = (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = values.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(o.id)}
            className={`h-9 rounded-full px-3 text-[13px] font-[500] transition-colors ${
              on ? 'border border-cv-text bg-cv-text text-white' : 'border border-cv-control bg-cv-surface text-cv-text hover:border-cv-muted'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
  if (bare) return chips;
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className={`${fieldLabel} mb-2 p-0`}>
        {legend} {sub && <span className="font-[400] text-cv-muted">{sub}</span>}
      </legend>
      {chips}
    </fieldset>
  );
}

export interface ContractorValue {
  notified: boolean;
  name: string;
  jobRef: string;
}

/** "Contractor notified", who, and their job reference. */
export function ContractorBox({
  label = 'Contractor notified',
  placeholder = 'Contractor',
  value,
  onChange,
  suggestions,
  idPrefix,
}: {
  label?: string;
  placeholder?: string;
  value: ContractorValue;
  onChange: (v: ContractorValue) => void;
  suggestions: string[];
  idPrefix: string;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-[10px] border border-cv-border bg-cv-subtle p-4">
      <label className="flex min-h-6 items-center gap-2.5 text-[14px] font-[500]">
        <input
          type="checkbox"
          checked={value.notified}
          onChange={(e) => onChange({ ...value, notified: e.target.checked })}
          className="m-0 h-[18px] w-[18px] accent-[#16181D]"
        />
        {label}
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-ctr`} className="text-[12px] font-[500] text-cv-muted">
            Contractor
          </label>
          <input
            id={`${idPrefix}-ctr`}
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            list={`${idPrefix}-ctr-list`}
            placeholder={placeholder}
            maxLength={120}
            className={fieldSmall}
          />
          <datalist id={`${idPrefix}-ctr-list`}>
            {suggestions.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-ref`} className="text-[12px] font-[500] text-cv-muted">
            Job reference
          </label>
          <input
            id={`${idPrefix}-ref`}
            value={value.jobRef}
            onChange={(e) => onChange({ ...value, jobRef: e.target.value })}
            placeholder="Optional"
            maxLength={60}
            className={`${fieldSmall} font-mono placeholder:font-sans`}
          />
        </div>
      </div>
    </div>
  );
}

/** Names used before, most recent first, without duplicates. */
export function recentNames<T extends { at: number }>(items: T[], pick: (i: T) => string | undefined): string[] {
  const seen = new Map<string, { name: string; at: number }>();
  for (const i of items) {
    const name = pick(i)?.trim();
    if (!name) continue;
    const k = name.toLowerCase();
    const prev = seen.get(k);
    if (!prev || prev.at < i.at) seen.set(k, { name, at: i.at });
  }
  return [...seen.values()].sort((a, b) => b.at - a.at).map((v) => v.name);
}
