// What the app is used for right now. INVICTUS has grown many pages; this
// keeps it to the handful that are in daily use. Everything not listed here
// is hidden from every menu and, if someone opens its address anyway, sends
// them back to the dashboard — for everyone, the master admin included.
//
// The pages and their data are untouched: to bring one back, add its key
// here (and, for a page with its own address, take it off HIDDEN_ROUTES).

/** Menu pages that are on. Keys match AppSidebar's PageKey. */
export const ENABLED_PAGES: ReadonlySet<string> = new Set([
  'dashboard',
  'tasks',
  'sitemap',
  'firePanel',
  'cctv',
  'inspections',
  'archive',
  'reports',
  'admin', // Team Control
]);

/** Of those, the ones only the master admin sees. */
export const MASTER_ONLY_PAGES: ReadonlySet<string> = new Set(['admin']);

export function pageAllowed(key: string, isMaster: boolean): boolean {
  return ENABLED_PAGES.has(key) && (isMaster || !MASTER_ONLY_PAGES.has(key));
}

/** Addresses of hidden pages that live outside the tracker. */
export const HIDDEN_ROUTES: readonly string[] = [
  '/event-mode',
  '/estate-requests',
  '/checklists',
  '/audits',
  '/incidents',
  '/assignments',
  '/site-status',
  '/project-board',
  '/team',
  '/compliances',
  '/operations-control',
  '/park',
  '/scenic',
  // A removed section; old links and installed shortcuts land on the dashboard.
  '/hotel',
];

export function isHiddenRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return HIDDEN_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}
