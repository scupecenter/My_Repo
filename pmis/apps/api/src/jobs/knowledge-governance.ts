/**
 * Knowledge governance: the one governance queue over the knowledge base and
 * the wiki. Ownership, verification stamps, re-verification expiry, history
 * and the stale list already exist and are NOT re-implemented here; lessons
 * stay the Lessons Learned register. What is new is only the governance
 * decision: from page/lesson facts the system already keeps it derives one
 * prioritized queue of governance actions — assign an owner, re-verify,
 * link an orphan, resolve a duplicate title, review an unapproved lesson —
 * so an admin works one queue instead of hunting each list. Read-only: it
 * never edits, approves or deletes knowledge. Everything is OFF by default;
 * while disabled the queue is empty, exactly as before.
 *
 * Complete settings (setting key `knowledge.governance`): an admin only
 * chooses, activates and adds data; no coding is ever needed.
 */
export const KNOWLEDGE_GOVERNANCE_SETTINGS_KEY = 'knowledge.governance';

export interface KnowledgeGovernanceSettings {
  /** Master switch. Default off: the queue is empty. */
  enabled: boolean;
  /** Days past the verification due date at which re-verification is high severity. */
  overdueHighDays: number;
  /** Flag pages with no owner. */
  flagOwnerless: boolean;
  /** Flag pages linked to no site, team or register. */
  flagOrphans: boolean;
  /** Flag duplicate normalized titles inside one scope. */
  flagDuplicates: boolean;
  /** Flag lessons still unapproved after this many days; 0 disables the check. */
  unapprovedLessonDays: number;
  /** Cap on queue items returned, worst first. */
  maxItems: number;
}

export const KNOWLEDGE_GOVERNANCE_DEFAULTS: KnowledgeGovernanceSettings = {
  enabled: false,
  overdueHighDays: 30,
  flagOwnerless: true,
  flagOrphans: true,
  flagDuplicates: true,
  unapprovedLessonDays: 30,
  maxItems: 200,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

export function resolveKnowledgeGovernanceSettings(
  stored: Partial<KnowledgeGovernanceSettings> | null | undefined,
): KnowledgeGovernanceSettings {
  const s = stored ?? {};
  const d = KNOWLEDGE_GOVERNANCE_DEFAULTS;
  return {
    enabled: s.enabled === true,
    overdueHighDays: Math.round(clamp(s.overdueHighDays, 1, 3650, d.overdueHighDays)),
    flagOwnerless: s.flagOwnerless !== false,
    flagOrphans: s.flagOrphans !== false,
    flagDuplicates: s.flagDuplicates !== false,
    unapprovedLessonDays: Math.round(clamp(s.unapprovedLessonDays, 0, 3650, d.unapprovedLessonDays)),
    maxItems: Math.round(clamp(s.maxItems, 1, 5000, d.maxItems)),
  };
}

export interface KnowledgeItemFacts {
  id: string;
  kind: 'wiki_page' | 'lesson';
  title: string;
  /** Scope the duplicate check is confined to (team, register, region...). */
  scope: string;
  ownerId: string | null;
  /** Days past the verification due date; negative or null when not due. */
  verificationOverdueDays?: number | null;
  /** Sites/teams/registers the item is linked to. */
  linkCount: number;
  /** Lesson approval state; lessons only. */
  approved?: boolean;
  /** Days since the lesson was created; lessons only. */
  ageDays?: number;
}

export type KnowledgeGovernanceAction =
  | 'assign_owner'
  | 'reverify'
  | 'link_orphan'
  | 'resolve_duplicate'
  | 'review_unapproved';

export interface KnowledgeGovernanceItem {
  itemId: string;
  action: KnowledgeGovernanceAction;
  severity: 'high' | 'medium';
  detail: string;
  weight: number;
}

const normalizeTitle = (title: string): string => title.trim().toLowerCase().replace(/\s+/g, ' ');

/** The one governance queue; pure and deterministic over the facts given. */
export function knowledgeGovernanceQueue(
  stored: Partial<KnowledgeGovernanceSettings> | null | undefined,
  items: KnowledgeItemFacts[],
): KnowledgeGovernanceItem[] {
  const settings = resolveKnowledgeGovernanceSettings(stored);
  if (!settings.enabled) return [];
  const queue: KnowledgeGovernanceItem[] = [];

  if (settings.flagDuplicates) {
    const seen = new Map<string, KnowledgeItemFacts>();
    for (const item of items) {
      const key = `${item.scope}|${normalizeTitle(item.title)}`;
      const first = seen.get(key);
      if (first && first.id !== item.id)
        queue.push({
          itemId: item.id,
          action: 'resolve_duplicate',
          severity: 'medium',
          detail: `Title duplicates ${first.id} in scope ${item.scope}.`,
          weight: 40,
        });
      else seen.set(key, item);
    }
  }

  for (const item of items) {
    const overdue = item.verificationOverdueDays;
    if (typeof overdue === 'number' && Number.isFinite(overdue) && overdue > 0)
      queue.push({
        itemId: item.id,
        action: 'reverify',
        severity: overdue >= settings.overdueHighDays ? 'high' : 'medium',
        detail: `Verification is ${Math.round(overdue)} day(s) overdue.`,
        weight: 50 + Math.min(overdue, 365),
      });
    if (settings.flagOwnerless && !item.ownerId)
      queue.push({
        itemId: item.id,
        action: 'assign_owner',
        severity: 'high',
        detail: 'No owner is assigned.',
        weight: 80,
      });
    if (settings.flagOrphans && item.linkCount <= 0)
      queue.push({
        itemId: item.id,
        action: 'link_orphan',
        severity: 'medium',
        detail: 'Linked to no site, team or register.',
        weight: 30,
      });
    if (
      item.kind === 'lesson' &&
      settings.unapprovedLessonDays > 0 &&
      item.approved === false &&
      typeof item.ageDays === 'number' &&
      item.ageDays >= settings.unapprovedLessonDays
    )
      queue.push({
        itemId: item.id,
        action: 'review_unapproved',
        severity: 'medium',
        detail: `Lesson is unapproved for ${Math.round(item.ageDays)} day(s).`,
        weight: 45,
      });
  }

  queue.sort((a, b) => b.weight - a.weight || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
  return queue.slice(0, settings.maxItems);
}
