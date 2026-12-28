import type { components } from '@/api/schema';
import { ADMIN_ONLY, NAV } from '@/lib/navItems';
import type { Layout, NavHead, NavSub } from './navLayout';

/**
 * The personal sidebar (owner approval 2026-11-27, the improvement proposal item 4; migration 0242, contract 0.15.231).
 * The choices save in the profile (ui_prefs.sidebar), so they follow the user to every device; the organization layout and the
 * server's permission list still apply first, the overlay only hides screens, reorders them inside their heading, restyles the
 * badges and pins shortcuts.
 */
export type UiNav = components['schemas']['UiNav'];
export type BadgeStyle = NonNullable<UiNav['badge_style']>;
export const BADGE_STYLES: BadgeStyle[] = ['full', 'dot', 'none'];

/** Screens a person can never hide: Dashboard is the fixed first entry of the menu (it is the way home). */
const NEVER_HIDDEN: readonly string[] = ['dashboard'];
export const isHideable = (key: string) => !NEVER_HIDDEN.includes(key);
/** Device-local choice (Profile, My sidebar): whether the search box (Ctrl+K) also finds the screens hidden from the menu. Off by default. */
export const PALETTE_HIDDEN_KEY = 'workspace.palette.include_hidden';

const KEY = /^[a-z0-9_.]{1,60}$/;
const HEAD = /^[a-z0-9_.-]{1,60}$/;
const cleanList = (v: unknown, max: number, re: RegExp = KEY): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'string' && re.test(x) && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out.slice(0, max);
};

/** The screens a person can never move (N6 part 2): the admin-only ones and the Admin group. Nothing is ever moved into the Admin heading either. */
export const ADMIN_HEADING = 'admin';
export const isMovable = (key: string): boolean => {
  if (ADMIN_ONLY.has(key)) return false;
  const n = NAV.find((x) => x.key === key);
  return !(n && (n.group === 'admin' || n.group === 'logs')) && key !== 'dashboard';
};
const cleanMoves = (v: unknown): Record<string, string> | undefined => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, h] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= 200) break;
    if (KEY.test(k) && typeof h === 'string' && HEAD.test(h) && h !== ADMIN_HEADING && isMovable(k)) out[k] = h;
  }
  return out;
};

/** Keeps only the known keys with allowed values (server data is already checked; this guards older cached copies). */
export function sanitizeUiNav(raw: unknown): UiNav {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: UiNav = {};
  const bs = r.badge_style;
  if (bs === 'full' || bs === 'dot' || bs === 'none') out.badge_style = bs;
  if (r.mode === 'pinned' || r.mode === 'autohide') out.mode = r.mode;
  const hidden = cleanList(r.hidden, 200)?.filter(isHideable); if (hidden) out.hidden = hidden;
  const order = cleanList(r.order, 200); if (order) out.order = order;
  const pins = cleanList(r.pins, 20); if (pins) out.pins = pins;
  const moves = cleanMoves(r.moves); if (moves) out.moves = moves;
  const ho = cleanList(r.heading_order, 100, HEAD); if (ho) out.heading_order = ho;
  return out;
}

const isSub = (c: string | NavSub): c is NavSub => typeof c === 'object' && c !== null;

/** The permitted screens minus the ones the person hid (the screens the menu shows), for the search box and the group pages. */
export const withoutHidden = <T extends { key: string }>(items: T[], prefs: UiNav | null | undefined): T[] => {
  const h = new Set(sanitizeUiNav(prefs ?? {}).hidden ?? []);
  return items.filter((i) => !h.has(i.key));
};

/**
 * The personal overlay over the organization layout: a hidden screen drops out; the `order` list sorts the screens of each
 * heading and sub-heading (the named screens first, in the list's order; the rest keep the organization order). Headings and
 * sub-headings themselves stay where the organization put them.
 */
export function applySidebarOverlay(layoutIn: Layout, prefs: UiNav | null | undefined): Layout {
  const p = sanitizeUiNav(prefs ?? {});
  const layout = relocate(layoutIn, p);
  const hidden = new Set(p.hidden ?? []);
  const rank = new Map((p.order ?? []).map((k, i) => [k, i] as const));
  // 12340: an order saved before the steering committee entry existed names PMO but not the committee; unnamed screens
  // sort after named ones, which would drop the committee below PMO. It takes the place just above PMO instead (an
  // explicit later order naming the committee is respected as saved).
  if (!rank.has('steering_committee') && rank.has('pmo')) rank.set('steering_committee', rank.get('pmo')! - 0.5);
  const sortKeys = (keys: string[]): string[] => {
    const kept = keys.filter((k) => !hidden.has(k));
    if (!rank.size) return kept;
    return kept
      .map((k, i) => [k, i] as const)
      .sort((a, b) => {
        const ra = rank.get(a[0]);
        const rb = rank.get(b[0]);
        if (ra === undefined && rb === undefined) return a[1] - b[1];
        if (ra === undefined) return 1;
        if (rb === undefined) return -1;
        return ra - rb;
      })
      .map(([k]) => k);
  };
  const applyTo = (children: (string | NavSub)[]): (string | NavSub)[] => {
    // the sorted screens fill the screen slots in order; a hidden screen's slot disappears; a sub-heading stays in its place
    const sorted = sortKeys(children.filter((c): c is string => typeof c === 'string'));
    let i = 0;
    const out: (string | NavSub)[] = [];
    for (const c of children) {
      if (isSub(c)) { out.push({ ...c, children: sortKeys(c.children) }); continue; }
      if (hidden.has(c)) continue;
      out.push(sorted[i++]!);
    }
    return out;
  };
  return { headings: layout.headings.map((h) => ({ ...h, children: applyTo(h.children) })) };
}

/**
 * N6 part 2: the personal moves (a screen under another heading) and the personal order of the main headings. A move whose target
 * heading does not exist is ignored; the Admin heading keeps its place last unless the person never named it. Visibility only: the
 * permission list has already filtered the screens, and an admin-only screen is never movable (see `isMovable`).
 */
function relocate(layout: Layout, p: UiNav): Layout {
  const moves = p.moves ?? {};
  const ids = new Set(layout.headings.map((h) => h.id));
  const eff = Object.entries(moves).filter(([, h]) => ids.has(h));
  let heads: NavHead[] = layout.headings;
  if (eff.length) {
    const mv = new Map(eff);
    const strip = (cs: (string | NavSub)[]): (string | NavSub)[] => cs.filter((c) => typeof c !== 'string' || !mv.has(c)).map((c) => (typeof c === 'string' ? c : { ...c, children: c.children.filter((k) => !mv.has(k)) }));
    heads = heads.map((h) => {
      const added = eff.filter(([, to]) => to === h.id).map(([k]) => k);
      return { ...h, children: [...strip(h.children), ...added] };
    });
  }
  const ho = p.heading_order ?? [];
  if (ho.length) {
    const rank = new Map(ho.map((id, i) => [id, i] as const));
    const admin = heads.filter((h) => h.id === ADMIN_HEADING);
    const rest = heads.filter((h) => h.id !== ADMIN_HEADING).map((h, i) => [h, i] as const)
      .sort((a, b) => (rank.get(a[0].id) ?? 1e6 + a[1]) - (rank.get(b[0].id) ?? 1e6 + b[1])).map(([h]) => h);
    heads = [...rest, ...admin];
  }
  return { headings: heads };
}
