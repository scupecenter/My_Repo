import { Injectable } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { decodeCursor, encodeCursor, parseLimit } from "../common/cursor";
import { Prisma } from "../generated/prisma/client";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { uuidSchema } from "../common/zod";
import { RecordLocksService } from "./record-locks.service";
import { DbService } from "../db/db.service";
import { FollowService } from "../follow/follow.service";
import { LabelsService } from "../labels/labels.service";
import { RegistersService } from "../registers/registers.service";
import { WorkflowService } from "../workflow/workflow.service";

/**
 * FR-6b..d (no migration, contract 0.15.927): follows, labels and activity of any record by kind and id, in the same shape as the comment reader of FR-6a.
 * It adds no rule of its own. Every call finds the record and hands the work to the service that already owns that kind (FollowService, LabelsService,
 * WorkflowService.history, RegistersService.history), so the visibility, region and module checks, the paging and the DTOs are those of the existing
 * endpoints. A kind without the active feature in entity_features answers 404, so hiding the feature in Settings hides it here too. Stopping a follow is
 * allowed after the feature is hidden: it removes only the caller's own watch. Activity has no feature row: it is offered for a kind that has any active
 * feature and a history reader (task, register record).
 */
@Injectable()
export class EntityActionsService {
  constructor(
    private readonly db: DbService,
    private readonly follow: FollowService,
    private readonly labels: LabelsService,
    private readonly workflow: WorkflowService,
    private readonly registers: RegistersService,
    private readonly locks: RecordLocksService,
  ) {}

  private check(kind: string, id: string): void {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
  }

  private async feature(kind: string, feature: string): Promise<void> {
    const f = await this.db.tx.$queryRaw<{ code: string }[]>`SELECT code FROM entity_features WHERE kind = ${kind} AND feature = ${feature} AND is_active`;
    if (!f[0]) throw problems.notFound();
  }

  private async anyFeature(kind: string): Promise<void> {
    const f = await this.db.tx.$queryRaw<{ code: string }[]>`SELECT code FROM entity_features WHERE kind = ${kind} AND is_active LIMIT 1`;
    if (!f[0]) throw problems.notFound();
  }

  /** The register of a record, by its stable entity id. */
  private async registerOf(id: string): Promise<{ id: string; register_key: string }> {
    const r = await this.db.tx.$queryRaw<{ id: string; register_key: string }[]>`
      SELECT id::text AS id, register_key FROM register_records WHERE entity_id = ${id}::uuid ORDER BY is_current DESC, version_no DESC LIMIT 1`;
    if (!r[0]) throw problems.notFound();
    return r[0];
  }

  async followOn(auth: AuthContext, kind: string, id: string) {
    this.check(kind, id);
    await this.feature(kind, "follows");
    if (kind === "site") return this.follow.followSite(auth, id);
    if (kind === "register_record") return this.follow.followRecord(auth, (await this.registerOf(id)).register_key, id);
    throw problems.notFound();
  }

  async followOff(auth: AuthContext, kind: string, id: string): Promise<void> {
    this.check(kind, id);
    if (kind === "site") return this.follow.unfollowSite(auth, id);
    if (kind === "register_record") return this.follow.unfollowRecord(auth, (await this.registerOf(id)).register_key, id);
    throw problems.notFound();
  }

  async labelsOf(auth: AuthContext, kind: string, id: string) {
    this.check(kind, id);
    await this.feature(kind, "labels");
    if (kind === "register_record") await this.registerOf(id);
    return this.labels.links({ kind, ref_id: id });
  }

  async activity(auth: AuthContext, kind: string, id: string, q: Record<string, unknown>) {
    this.check(kind, id);
    await this.anyFeature(kind);
    if (kind !== "task" && kind !== "register_record") throw problems.notFound();
    const reg = kind === "register_record" ? await this.registerOf(id) : null;
    const history = (qq: Record<string, unknown>) => (reg ? this.registers.history(auth, reg.register_key, reg.id, qq) : this.workflow.history(auth, id, qq));
    // Default: the history alone, exactly as before. `include=comments,links` merges those sources into one feed (FR-6 step 2).
    const inc = new Set((oneParam(q, "include") ?? "").split(",").filter(Boolean));
    if ([...inc].some((x) => x !== "comments" && x !== "links" && x !== "locks")) throw problems.validation([{ path: "/include", code: "invalid", message: "include is comments, links, locks or a list of them." }]);
    if (inc.size === 0) return history(q);
    const commentsOn = inc.has("comments") && (await this.db.tx.$queryRaw<{ code: string }[]>`SELECT code FROM entity_features WHERE kind = ${kind} AND feature = 'comments' AND is_active`).length > 0;
    const limit = parseLimit(oneParam(q, "limit"));
    const cursor = oneParam(q, "cursor");
    decodeCursor(cursor, 2); // a bad cursor is a 400 before any read
    const sub = { limit: String(limit), ...(cursor ? { cursor } : {}) };
    // Each source keeps its own read checks, paging and DTO; both order by (created_at, id) and take the same (timestamp, id) cursor.
    const h = await history(sub);
    const c = commentsOn ? (reg ? await this.registers.comments(auth, reg.register_key, reg.id, sub) : await this.workflow.comments(auth, id, sub)) : { items: [] as unknown[], page: { limit, next_cursor: null as string | null } };
    // Links: the rows of record_links that touch this record. The table is read with its own row-level rule (both ends must be readable), so a link to a record the caller cannot read is not listed.
    const links = inc.has("links") ? await this.links(kind, id, limit, cursor) : [];
    // Lock changes: locked and unlocked events of the record (record_locks; register records and warehouse items keep their own locks and are not listed here).
    const lockEv = inc.has("locks") ? await this.locks.events(kind, id, limit, decodeCursor(cursor, 2) as [string, string] | null) : [];
    type Row = { kind: "history" | "comment" | "link" | "lock"; at: string; id: string; item: unknown };
    const at = (x: unknown): string => new Date((x as { created_at: string | Date }).created_at).toISOString();
    const rows: Row[] = [
      ...h.items.map((x): Row => ({ kind: "history", at: at(x), id: String((x as { id: string }).id), item: x })),
      ...(c.items as unknown[]).map((x): Row => ({ kind: "comment", at: at(x), id: String((x as { id: string }).id), item: x })),
      ...links.map((x): Row => ({ kind: "link", at: x.created_at.toISOString(), id: x.id, item: { id: x.id, link_type: x.link_type, direction: x.direction, other_kind: x.other_kind, other_id: x.other_id, created_at: x.created_at } })),
      ...lockEv.map((x): Row => ({ kind: "lock", at: x.at.toISOString(), id: x.id, item: { id: x.id, action: x.action, reason: x.reason, by: x.by_name, created_at: x.at } })),
    ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const more = rows.length > limit || !!h.page.next_cursor || !!c.page.next_cursor || links.length > limit || lockEv.length > limit;
    return { items: page.map((r) => ({ kind: r.kind, at: r.at, ...(r.item as object) })), page: { limit, next_cursor: more && last ? encodeCursor([last.at, last.id]) : null } };
  }

  private async links(kind: string, id: string, limit: number, cursor: string | undefined) {
    const c = decodeCursor(cursor, 2);
    const after = c ? Prisma.sql`AND (l.created_at, l.id) > (${c[0]}::timestamptz, ${c[1]}::uuid)` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ id: string; link_type: string; direction: string; other_kind: string; other_id: string; created_at: Date }[]>(Prisma.sql`
      SELECT l.id::text AS id, l.link_type, CASE WHEN l.from_kind = ${kind} AND l.from_id = ${id}::uuid THEN 'out' ELSE 'in' END AS direction,
             CASE WHEN l.from_kind = ${kind} AND l.from_id = ${id}::uuid THEN l.to_kind ELSE l.from_kind END AS other_kind,
             (CASE WHEN l.from_kind = ${kind} AND l.from_id = ${id}::uuid THEN l.to_id ELSE l.from_id END)::text AS other_id, l.created_at
        FROM record_links l JOIN link_types t ON t.code = l.link_type AND t.is_active
       WHERE ((l.from_kind = ${kind} AND l.from_id = ${id}::uuid) OR (l.to_kind = ${kind} AND l.to_id = ${id}::uuid)) ${after}
       ORDER BY l.created_at, l.id LIMIT ${limit + 1}`);
    return rows;
  }
}
