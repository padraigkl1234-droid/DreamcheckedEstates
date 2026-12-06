// The app is cut down to a handful of pages (lib/appScope). These check the
// menu offers exactly those, Team Control only to the master, and that the
// hidden pages' own addresses are caught.

import { describe, expect, it } from 'vitest';
import { getVisibleNavItems } from '@/components/AppSidebar';
import { isHiddenRoute, pageAllowed } from '@/lib/appScope';

const keys = (isAdmin: boolean, isMaster: boolean) => getVisibleNavItems(isAdmin, undefined, isMaster).map((i) => i.key).sort();

describe('app scope', () => {
  it('the master sees the nine pages, Team Control included', () => {
    expect(keys(true, true)).toEqual(['admin', 'archive', 'cctv', 'dashboard', 'firePanel', 'inspections', 'reports', 'sitemap', 'tasks']);
  });

  it('a commander or anyone else sees the same, without Team Control', () => {
    const rest = ['archive', 'cctv', 'dashboard', 'firePanel', 'inspections', 'reports', 'sitemap', 'tasks'];
    expect(keys(true, false)).toEqual(rest);
    expect(keys(false, false)).toEqual(rest);
    expect(pageAllowed('admin', false)).toBe(false);
  });

  it('hidden pages stay hidden, even for the master', () => {
    for (const k of ['calendar', 'shows', 'showLog', 'compliance', 'siteStatus', 'projectBoard', 'team', 'checklists', 'audits']) {
      expect(pageAllowed(k, true)).toBe(false);
    }
  });

  it("catches a hidden page's address, and leaves the kept ones alone", () => {
    for (const r of ['/team', '/project-board', '/site-status', '/incidents/abc', '/event-mode', '/checklists']) expect(isHiddenRoute(r)).toBe(true);
    for (const r of ['/fire-panel', '/cctv', '/inspections', '/jarvis-tracker', '/site-map/ballroom', '/settings', '/master', '/teamwork']) expect(isHiddenRoute(r)).toBe(false);
  });
});
