import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { LinkTypesService } from '../relations/link-types.service';
import type { ChecklistItemDto } from './task-checklist.service';

export const CHECKLIST_KINDS = ['task', 'snag', 'register_record'] as const;
type Kind = (typeof CHECKLIST_KINDS)[number];

const addSchema = z.object({ label: z.string().trim().min(1).max(200), weight: z.number().int().min(1).max(100).optional() }).strict();
const setSchema = z.object({ done: z.boolean() }).strict();

interface Row { id: string; position: number; label: string; weight: number; done: boolean; by_id: string | null; by_name: string | null; done_at: Date | null }
const DEFAULT_DONE_STATES = ['approved', 'closed', 'completed', 'done'];
interface SubItem { link_type: string; link_name_en: string; link_name_ar: string; kind: string; id: string; label: string; state: string | null; href: string | null; done: boolean }
interface Rollup { done: number; total: number; pct: number | null; weighted: boolean }

/**
 * UX-6 step 1: the checklist of #812 inside any record (task, snag, register record), one mechanism and one table. It has no permission rule of its own:
 * the database doors (checklist_add / _set / _remove / _rollup) apply the right that already reads and edits the parent record. The roll-up is derived:
 * done / total, or by item weights for the kinds listed in Settings > Screens (ui.features, section checklists).
 */
@Injectable()
export class RecordChecklistService {
  constructor(
    private readonly db: DbService,
    private readonly links: LinkTypesService,
  ) {}

  private kind(raw: string): Kind {
    if (!(CHECKLIST_KINDS as readonly string[]).includes(raw)) throw problems.notFound('A checklist belongs to a task, a snag or a register record.');
    return raw as Kind;
  }

  private async items(kind: Kind, id: string): Promise<(ChecklistItemDto & { weight: number })[]> {
    const rows = await this.db.tx.$queryRaw<Row[]>`
      SELECT i.id::text AS id, i.position, i.label, i.weight::int AS weight, i.done, i.done_by::text AS by_id, u.display_name AS by_name, i.done_at
      FROM task_checklist_items i LEFT JOIN users u ON u.id = i.done_by
      WHERE i.entity_kind = ${kind}::text AND i.entity_id = ${id}::uuid ORDER BY i.position, i.created_at`;
    return rows.map((r) => ({
      id: r.id, position: r.position, label: r.label, weight: r.weight, done: r.done,
      done_by: r.by_id ? { id: r.by_id, display_name: r.by_name ?? '' } : null, done_at: r.done_at?.toISOString() ?? null,
    }));
  }

  private async owned(kind: Kind, id: string, rawItem: string): Promise<string> {
    const item = parse(uuidSchema, rawItem);
    const r = await this.db.tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM task_checklist_items WHERE id = ${item}::uuid AND entity_kind = ${kind}::text AND entity_id = ${id}::uuid`;
    if (Number(r[0]?.n ?? 0) === 0) throw problems.notFound('The checklist item does not exist on this record.');
    return item;
  }

  /**
   * UX-6 step 2: the sub-items. The records linked to this one (FR-2 record_links) by the link types listed in Settings > Screens (checklists.sub_item_link_types)
   * are counted next to the items of the checklist; one is done when its state is in checklists.done_states. The linked records are read with the rule of the
   * related panel (LinkTypesService.ofRecord), so one the caller may not see is neither counted nor described. Nothing is stored: the roll-up stays derived.
   */
  private async subItems(auth: AuthContext, kind: Kind, id: string): Promise<SubItem[]> {
    const cfg = (await this.db.tx.$queryRaw<{ j: { sub_item_link_types?: string[]; done_states?: string[] } | null }[]>`SELECT public.ui_features_json() -> 'sections' -> 'checklists' AS j`)[0]?.j ?? {};
    const types = new Set(cfg.sub_item_link_types ?? []);
    if (types.size === 0) return [];
    const done = new Set((cfg.done_states ?? DEFAULT_DONE_STATES).map((x) => x.toLowerCase()));
    // A caller without the view right of the kind's module sees the checklist as before, with no sub-items.
    const r = await this.links.ofRecord(auth, kind, id).catch(() => ({ items: [] as Record<string, unknown>[] }));
    const out: SubItem[] = [];
    const seen = new Set<string>();
    for (const x of r.items) {
      const t = String(x.link_type);
      const k = `${String(x.kind)}:${String(x.id)}`;
      if (!types.has(t) || seen.has(k)) continue;
      seen.add(k);
      const state = x.state == null ? null : String(x.state);
      out.push({
        link_type: t, link_name_en: String(x.link_name_en ?? t), link_name_ar: String(x.link_name_ar ?? t), kind: String(x.kind), id: String(x.id), label: String(x.label ?? ''),
        state, href: x.href == null ? null : String(x.href), done: state !== null && done.has(state.toLowerCase()),
      });
    }
    return out;
  }

  async list(auth: AuthContext, rawKind: string, rawId: string) {
    const kind = this.kind(rawKind), id = parse(uuidSchema, rawId);
    const roll = (await this.db.tx.$queryRaw<{ j: Rollup }[]>`SELECT checklist_rollup(${kind}::text, ${id}::uuid) AS j`)[0]!.j;
    const can = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT checklist_can_edit(${kind}::text, ${id}::uuid) AS ok`;
    const items = await this.items(kind, id);
    const sub = await this.subItems(auth, kind, id);
    // A sub-item counts once, with the weight of 1 (its own record carries no weight); the weighted percent adds it to both sides.
    const subDone = sub.filter((x) => x.done).length;
    const total = roll.total + sub.length, done = roll.done + subDone;
    let pct = roll.pct;
    if (sub.length > 0) {
      if (roll.weighted) {
        const wt = items.reduce((a, i) => a + i.weight, 0) + sub.length, wd = items.filter((i) => i.done).reduce((a, i) => a + i.weight, 0) + subDone;
        pct = wt === 0 ? null : Math.round((1000 * wd) / wt) / 10;
      } else pct = total === 0 ? null : Math.round((1000 * done) / total) / 10;
    }
    return { kind, entity_id: id, can_edit: can[0]?.ok === true, done, total, pct, weighted: roll.weighted, items, sub_items: sub };
  }

  async add(rawKind: string, rawId: string, raw: unknown) {
    const kind = this.kind(rawKind), id = parse(uuidSchema, rawId);
    const b = parse(addSchema, raw);
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT checklist_add(${kind}::text, ${id}::uuid, ${b.label}::text, ${b.weight ?? 1}::int)::text AS id`;
    return (await this.items(kind, id)).find((i) => i.id === r[0]!.id)!;
  }

  async set(rawKind: string, rawId: string, rawItem: string, raw: unknown) {
    const kind = this.kind(rawKind), id = parse(uuidSchema, rawId);
    const item = await this.owned(kind, id, rawItem);
    const b = parse(setSchema, raw);
    await this.db.tx.$executeRaw`SELECT checklist_set(${item}::uuid, ${b.done}::boolean)`;
    return (await this.items(kind, id)).find((i) => i.id === item)!;
  }

  async remove(rawKind: string, rawId: string, rawItem: string): Promise<void> {
    const kind = this.kind(rawKind), id = parse(uuidSchema, rawId);
    const item = await this.owned(kind, id, rawItem);
    await this.db.tx.$executeRaw`SELECT checklist_remove(${item}::uuid)`;
  }
}
