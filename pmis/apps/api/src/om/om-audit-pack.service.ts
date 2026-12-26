import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { buildAuditPack, omAuditPackSchema, omTcoSchema } from "./om-audit-pack";

/**
 * Items 36/40/46 (migration 999753) inside carrier #4462: Audit Pack
 * generation/download/revoke and the energy/TCO Report Center read over
 * the one telemetry table + lease obligations. Settings OFF by default;
 * DB doors enforce redaction, expiry and revocation; can_execute=false.
 */
@Injectable()
export class OmAuditPackService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_audit_pack_create: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_audit_pack_create(${j}::jsonb) AS j`,
      om_audit_pack_list: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_audit_pack_list(${j}::jsonb) AS j`,
      om_tco_summary: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_tco_summary(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om audit door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** POST /om/audit-packs: build (redacted) pack, store evidence, Outbox notify. */
  async create(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const b = parse(omAuditPackSchema, raw);
    const built = buildAuditPack({
      audience: b.audience,
      projectId: b.project_id ?? null,
      rows: b.rows,
      generatedAt: new Date().toISOString(),
    });
    return this.door("om_audit_pack_create", {
      region_id: b.region_id,
      project_id: b.project_id ?? null,
      external_party_id: b.external_party_id ?? null,
      audience: b.audience,
      period_from: b.period_from ?? null,
      period_to: b.period_to ?? null,
      csv_text: built.csvText,
      summary_text: built.summaryText,
    });
  }

  /** GET /om/audit-packs: pack evidence list in caller region scope. */
  async list(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const q = (raw ?? {}) as Record<string, unknown>;
    return this.door("om_audit_pack_list", { project_id: q.project_id ?? null });
  }

  /** GET /om/audit-packs/:id/download: ZIP bytes; DB enforces expiry/revoke. */
  async download(auth: AuthContext, id: string): Promise<Buffer> {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT om_audit_pack_get(${id}::uuid) AS j`;
    const pack = r[0]?.j ?? {};
    const manifestText = JSON.stringify(pack.manifest ?? {}, null, 2);
    const { zipStore } = await import("./om-audit-pack");
    return zipStore([
      { name: "summary.txt", data: String(pack.summary_text ?? "") },
      { name: "data.csv", data: String(pack.csv_text ?? "") },
      { name: "manifest.json", data: manifestText },
    ]);
  }

  /** POST /om/audit-packs/:id/revoke: revoke the timed link. */
  async revoke(auth: AuthContext, id: string) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT om_audit_pack_revoke(${id}::uuid) AS j`;
    return r[0]?.j;
  }

  /** GET /om/tco-summary: energy/TCO rows with sources named present/absent. */
  async tco(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    return this.door("om_tco_summary", parse(omTcoSchema, raw ?? {}));
  }
}
