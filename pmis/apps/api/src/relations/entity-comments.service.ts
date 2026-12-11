import { Injectable } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { RegistersService } from "../registers/registers.service";
import { WorkflowService } from "../workflow/workflow.service";

/**
 * FR-6 (no migration, contract 0.15.925): ONE comment reader for every kind of record that has the `comments` feature (entity_features, FR-5). It adds no rule
 * of its own: it finds the record and hands the read to the reader that already owns that kind (tasks: WorkflowService.comments; register records:
 * RegistersService.comments), so the visibility, region and module checks, the paging and the DTO are exactly those of the existing endpoints. A kind whose
 * `comments` row is missing or inactive answers 404, so hiding the feature in Settings hides this read too.
 */
@Injectable()
export class EntityCommentsService {
  constructor(
    private readonly db: DbService,
    private readonly workflow: WorkflowService,
    private readonly registers: RegistersService,
  ) {}

  async list(auth: AuthContext, kind: string, id: string, q: Record<string, unknown>) {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const f = await this.db.tx.$queryRaw<{ code: string }[]>`SELECT code FROM entity_features WHERE kind = ${kind} AND feature = 'comments' AND is_active`;
    if (!f[0]) throw problems.notFound();
    if (kind === "task") return this.workflow.comments(auth, id, q);
    if (kind === "register_record") {
      const r = await this.db.tx.$queryRaw<{ id: string; register_key: string }[]>`
        SELECT id::text AS id, register_key FROM register_records WHERE entity_id = ${id}::uuid ORDER BY is_current DESC, version_no DESC LIMIT 1`;
      if (!r[0]) throw problems.notFound();
      return this.registers.comments(auth, r[0].register_key, r[0].id, q);
    }
    throw problems.notFound();
  }
}
