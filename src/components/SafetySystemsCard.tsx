'use client';

// The dashboard's view of the Fire Panel and CCTV: each one's health, what's
// pulling it down, and a link through. Loads both logs live, the same way
// their own pages do, and works the numbers out with the same rules.

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ChevronRight, Flame, Cctv } from 'lucide-react';
import { useProfile } from '@/components/ProfileProvider';
import { useHealthLog } from '@/components/health/useHealthLog';
import { BAND_LABEL, healthBand, panelStateAt, type FirePanelEvent, type HealthBand } from '@/lib/firePanel';
import { cctvStateAt, type CctvEvent } from '@/lib/cctv';
import { featureEnabled } from '@/lib/teams';

export interface SafetySummary {
  show: boolean;
  label: string;
  href: string;
  health: number;
  band: HealthBand;
  /** Short phrases on what's open, worst first. Empty when all clear. */
  issues: string[];
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Both systems' state, for the dashboard header and the card. */
export function useSafetySummary(): { fire: SafetySummary; cctv: SafetySummary; loaded: boolean } {
  const { profile, team, isMaster } = useProfile();
  const teamId = profile?.teamId ?? null;
  const fireLog = useHealthLog<FirePanelEvent>('firePanelEvents', teamId, 'fire panel log');
  const cctvLog = useHealthLog<CctvEvent>('cctvEvents', teamId, 'CCTV log');

  const fire = useMemo((): SafetySummary => {
    const s = panelStateAt(fireLog.events, fireLog.now);
    return {
      show: isMaster || featureEnabled(team?.features, 'firePanel'),
      label: 'Fire panel',
      href: '/fire-panel',
      health: s.health,
      band: healthBand(s.health),
      issues: [
        s.fireActive ? 'Fire in the last 24h' : '',
        s.openDisablements.length ? plural(s.openDisablements.length, 'disablement') : '',
        s.openFaults.length ? plural(s.openFaults.length, 'open fault') : '',
        s.activeEvent ? 'Event mode on' : '',
      ].filter(Boolean),
    };
  }, [fireLog.events, fireLog.now, isMaster, team?.features]);

  const cctv = useMemo((): SafetySummary => {
    const s = cctvStateAt(cctvLog.events, cctvLog.now);
    return {
      show: isMaster || featureEnabled(team?.features, 'cctv'),
      label: 'CCTV',
      href: '/cctv',
      health: s.health,
      band: healthBand(s.health),
      issues: [
        s.downCount ? `${s.downCount} offline` : '',
        s.issueCount ? `${s.issueCount} degraded` : '',
        s.missedDays ? plural(s.missedDays, 'missed check') : s.started && !s.checkedToday ? 'Daily check due' : '',
      ].filter(Boolean),
    };
  }, [cctvLog.events, cctvLog.now, isMaster, team?.features]);

  return { fire, cctv, loaded: fireLog.loaded && cctvLog.loaded };
}

const BAND_PILL: Record<HealthBand, string> = {
  healthy: 'bg-ok-tint text-ok-deep',
  attention: 'bg-sun-soft text-sun-ink',
  poor: 'bg-danger-tint text-danger-deep',
  critical: 'bg-danger-tint text-danger-deep',
};

export function SafetySystemsCard({ fire, cctv }: { fire: SafetySummary; cctv: SafetySummary }) {
  const rows = [
    { s: fire, Icon: Flame },
    { s: cctv, Icon: Cctv },
  ].filter((r) => r.s.show);
  if (!rows.length) return null;
  return (
    <div className="rounded-2xl bg-card px-[26px] py-[22px] max-md:px-4">
      <p className="text-[19px] font-extrabold text-ink">Safety systems</p>
      <div className="-mx-[26px] -mb-[22px] mt-2 max-md:-mx-4">
        {rows.map(({ s, Icon }, i) => (
          <Link
            key={s.href}
            href={s.href}
            className={`flex items-center gap-3 px-[26px] py-4 transition-colors hover:bg-ink/[0.03] max-md:px-4 ${i ? 'border-t border-line-row' : ''}`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink">
              <Icon className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-[15px] font-bold text-ink">{s.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${BAND_PILL[s.band]}`}>{BAND_LABEL[s.band]}</span>
              </span>
              <span className="mt-0.5 block truncate text-[13px] font-semibold text-ink-dim">{s.issues.length ? s.issues.join(' · ') : 'Nothing open'}</span>
            </span>
            <span className="shrink-0 font-mono text-[22px] font-extrabold tabular-nums text-ink">{s.health}%</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-placeholder" aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
