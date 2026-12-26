import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { buildAuditPack, omAuditPackSchema, omTcoSchema } from "./om-audit-pack";

/**
 * Items 36/40/46 (migration 999753) inside carrier #4462: Audit Pack
 * generation/download/revoke from system data only (om_audit_pack_source;
 * caller-sent rows refused by the strict schema and the DB doors) as
 * summary.pdf + data.xlsx + data.csv + manifest.json, and the actual
 * energy/TCO Report Center read (currency + period + settings prices)
 * over the one telemetry table + lease obligations, with telemetry
 * display. Settings OFF by default; DB doors enforce redaction, expiry
 * and revocation; can_execute=false.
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
      om_audit_pack_source: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_audit_pack_source(${j}::jsonb) AS j`,
      om_audit_pack_create: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_audit_pack_create(${j}::jsonb) AS j`,
      om_audit_pack_list: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_audit_pack_list(${j}::jsonb) AS j`,
      om_tco_summary: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_tco_summary(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om audit door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** POST /om/audit-packs: read system rows, build PDF/Excel/CSV pack, store evidence. */
  async create(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const b = parse(omAuditPackSchema, raw);
    const source = await this.door("om_audit_pack_source", {
      region_id: b.region_id,
      project_id: b.project_id ?? null,
      external_party_id: b.external_party_id ?? null,
      audience: b.audience,
      period_from: b.period_from ?? null,
      period_to: b.period_to ?? null,
    }) as { rows?: Record<string, unknown>[]; datasets?: string[]; missing?: string[];
            period_from?: string; period_to?: string; source_sha256?: string };
    const built = buildAuditPack({
      audience: b.audience,
      projectId: b.project_id ?? null,
      rows: source.rows ?? [],
      datasets: source.datasets ?? [],
      missing: source.missing ?? [],
      periodFrom: source.period_from ?? b.period_from ?? null,
      periodTo: source.period_to ?? b.period_to ?? null,
      sourceSha256: source.source_sha256 ?? null,
      regionId: b.region_id,
      generatedAt: new Date().toISOString(),
    });
    return this.door("om_audit_pack_create", {
      region_id: b.region_id,
      project_id: b.project_id ?? null,
      external_party_id: b.external_party_id ?? null,
      audience: b.audience,
      period_from: source.period_from ?? b.period_from ?? null,
      period_to: source.period_to ?? b.period_to ?? null,
      datasets: source.datasets ?? [],
      source_sha256: source.source_sha256 ?? null,
      signature: b.signature ?? null,
      signing_key_ref: b.signing_key_ref ?? null,
      csv_text: built.csvText,
      summary_text: built.summaryText,
      pdf_base64: built.pdf.toString("base64"),
      xlsx_base64: built.xlsx.toString("base64"),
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
      { name: "summary.pdf", data: Buffer.from(String(pack.pdf_base64 ?? ""), "base64") },
      { name: "data.xlsx", data: Buffer.from(String(pack.xlsx_base64 ?? ""), "base64") },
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

  /** GET /om/tco-summary: actual TCO (currency/period/settings) + telemetry display. */
  async tco(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    return this.door("om_tco_summary", parse(omTcoSchema, raw ?? {}));
  }
}
