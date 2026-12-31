import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { ProblemException } from '../common/problem';
import { DbCallService } from '../db/db-call.service';
import {
  gisAiDecideSchema, gisAiDraftSchema, gisAssignSchema, gisFieldCollectSchema,
  gisFieldReviewSchema, gisLayersSchema, gisNetworkSchema,
} from './gis.schema';
import { buildAiDraft, gisCsv, navigationLink, orderStops, type GisStop, type GisSummary } from './gis.rules';
import { z } from 'zod';
import { parseKpiImport } from './kpi-acceptance'; // FEAT-07

interface GisOverview {
  settings: Record<string, unknown> & { gis_provider?: string; gis_route_max_stops?: number; route_link_url?: string };
  projects: unknown[];
  layers: unknown[];
  networks: { id: string; sites: (GisStop & { latitude: number | null; longitude: number | null; has_coordinates: boolean })[] }[];
  summary: GisSummary;
  as_of: string;
}

/**
 * ISDP-08 (migration 12308, contract 0.15.12308): the GIS network layer, project -> network -> site,
 * over the merged SiteMap/TileMap/RoutePlanner and the QC geofence. OpenStreetMap (self-hosted tiles)
 * is the base provider; Google Maps is only the settings option of migration 9635 with the admin key.
 * Every door is a SECURITY DEFINER function checked against the sites grid and the caller's regions;
 * field collection is idempotent by client_id for the offline outbox; AI output is a draft only.
 */
@Injectable()
export class GisService {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
  ) {}

  private async one<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    return this.dbCall.call<T>(auth, sql);
  }

  /** GET /gis/overview?project_code= — hierarchy, layers, live dashboard summary. */
  async overview(auth: AuthContext, projectCode?: string) {
    await this.access.requireAnyModuleView(auth, ['sites', 'dashboard']);
    return this.one<GisOverview>(auth, Prisma.sql`SELECT gis_overview(${projectCode ?? null}::text) AS r`);
  }

  /** POST /gis/networks and PUT /gis/networks/:id — create or edit one network. */
  async saveNetwork(auth: AuthContext, id: string | undefined, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(gisNetworkSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_network_save(${JSON.stringify({ ...b, id: id ?? b.id })}::jsonb) AS r`);
  }

  /** POST /gis/networks/:id/sites — assign sites (project and region rules in the door). */
  async assignSites(auth: AuthContext, networkId: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(gisAssignSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_assign_sites(${networkId}::uuid, ${b.site_ids}::uuid[], ${b.role ?? 'node'}::text) AS r`);
  }

  /** DELETE /gis/networks/:id/sites/:siteId */
  async unassignSite(auth: AuthContext, networkId: string, siteId: string) {
    await this.access.requireModuleView(auth, 'sites');
    return this.one(auth, Prisma.sql`SELECT gis_unassign_site(${networkId}::uuid, ${siteId}::uuid) AS r`);
  }

  /** PUT /gis/layers — layer definitions, admin.settings with a reason. */
  async saveLayers(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(gisLayersSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_layers_save(${JSON.stringify(b.layers)}::jsonb, ${b.reason}::text) AS r`);
  }

  /**
   * GET /gis/route?network_id=&lat=&lon= — navigation order for one network from a start
   * point (the device position in the field, the map centre otherwise), with the external
   * navigation link only when the admin route-link template is set.
   */
  async route(auth: AuthContext, q: Record<string, unknown>) {
    const ov = await this.overview(auth, typeof q.project_code === 'string' ? q.project_code : undefined);
    // A named network that does not exist or is not visible is a 404, never a
    // silent fall-back to the first network (the caller would plan a route
    // over the wrong sites). Only an unnamed request takes the first visible.
    const wanted = typeof q.network_id === 'string' && q.network_id !== '' ? q.network_id : undefined;
    const network = wanted === undefined ? ov.networks[0] : ov.networks.find((n) => n.id === wanted);
    if (!network) throw new ProblemException(404, 'not_found', { detail: 'No such GIS network is visible.' });
    const lat = Number(q.lat ?? ov.settings.center_lat ?? 32.9);
    const lon = Number(q.lon ?? ov.settings.center_lon ?? 13.2);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      throw new ProblemException(422, 'validation_failed', { detail: 'lat and lon must be coordinates.' });
    }
    const stops: GisStop[] = network.sites
      .filter((s) => s.has_coordinates && s.latitude !== null && s.longitude !== null)
      .map((s) => ({ id: s.id, site_code: s.site_code, name: s.name, lat: s.latitude!, lon: s.longitude!, open_tasks: s.open_tasks, late_tasks: s.late_tasks }));
    const ordered = orderStops({ lat, lon }, stops, ov.settings.gis_route_max_stops ?? 50);
    return {
      network_id: network.id,
      provider: ov.settings.gis_provider ?? 'osm',
      start: { lat, lon },
      stops: ordered,
      total_m: ordered.length ? ordered[ordered.length - 1]!.total_m : 0,
      navigation_link: navigationLink(ov.settings.route_link_url ?? '', ordered),
      sites_without_coordinates: network.sites.filter((s) => !s.has_coordinates).length,
    };
  }

  /** POST /gis/field-collections — one field point, replay-safe for the offline outbox. */
  async collect(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ['sites', 'my_work']);
    const b = parse(gisFieldCollectSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_field_collect(${JSON.stringify(b)}::jsonb) AS r`);
  }

  /** GET /gis/field-collections?state= */
  async collections(auth: AuthContext, state?: string) {
    await this.access.requireModuleView(auth, 'sites');
    return this.one(auth, Prisma.sql`SELECT gis_field_list(${state ?? null}::text, 100) AS r`);
  }

  /** POST /gis/field-collections/:id/review */
  async review(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(gisFieldReviewSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_field_review(${id}::uuid, ${b.state}::text, ${b.note ?? null}::text) AS r`);
  }

  /** GET /gis/report?project_code=&format=json|csv — Report Center rows, sites.export in the door. */
  async report(auth: AuthContext, projectCode?: string) {
    await this.access.requireModuleView(auth, 'sites');
    return this.one<Record<string, unknown>[]>(auth, Prisma.sql`SELECT gis_report(${projectCode ?? null}::text) AS r`);
  }

  /** Report CSV; gisCsv neutralises spreadsheet formula prefixes (= + - @). */
  static toCsv(rows: Record<string, unknown>[]): string {
    return gisCsv(rows);
  }

  /** POST /gis/ai-drafts — a draft reading of the live summary; never applied by itself. */
  async aiDraft(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ['sites', 'ai']);
    const b = parse(gisAiDraftSchema, raw);
    const ov = await this.overview(auth, b.project_code);
    const draft = buildAiDraft(b.prompt, ov.summary, ov.settings.gis_provider ?? 'osm');
    return this.one(auth, Prisma.sql`SELECT gis_ai_draft_create(${JSON.stringify({ ...b, draft })}::jsonb) AS r`);
  }

  /** POST /gis/ai-drafts/:id/decide — human verdict only; approval applies nothing. */
  async aiDecide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(gisAiDecideSchema, raw);
    return this.one(auth, Prisma.sql`SELECT gis_ai_draft_decide(${id}::uuid, ${b.state}::text) AS r`);
  }

  // ---- FEAT-07: measured KPI acceptance (SSV, cluster, post-launch) ----
  async kpiDashboard(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'sites');
    return this.one(auth, Prisma.sql`SELECT kpi_dashboard_json() AS r`);
  }
  async kpiTargetSave(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return this.one(auth, Prisma.sql`SELECT kpi_target_save(
      ${JSON.stringify(payload)}::jsonb, ${String(reason)}::text) AS r`);
  }
  async kpiImport(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(z.object({
      text: z.string().max(500000).optional(),
      rows: z.array(z.record(z.unknown())).max(10000).optional(),
      scope_kind: z.enum(['site', 'cluster']).optional(),
      scope_ref: z.string().uuid().optional(),
      stage: z.enum(['ssv', 'cluster', 'post_launch']).optional(),
      vendor_party_id: z.string().uuid().optional(),
      contract_id: z.string().uuid().optional(),
      window_days: z.number().int().min(1).max(365).optional(),
      minimum_sample: z.number().int().min(0).max(1000000).optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const rows = b.rows ?? parseKpiImport(b.text ?? '');
    const { text: _text, rows: _rows, reason, ...scope } = b;
    return this.one(auth, Prisma.sql`SELECT kpi_import(
      ${JSON.stringify({ ...scope, rows })}::jsonb, ${reason}::text) AS r`);
  }
  async kpiEvaluate(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(z.object({
      scope_kind: z.enum(['site', 'cluster']),
      scope_ref: z.string().uuid(),
      stage: z.enum(['ssv', 'cluster', 'post_launch']),
      vendor_party_id: z.string().uuid().optional(),
      contract_id: z.string().uuid().optional(),
      window_days: z.number().int().min(1).max(365).optional(),
      minimum_sample: z.number().int().min(0).max(1000000).optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const { reason, ...payload } = b;
    return this.one(auth, Prisma.sql`SELECT kpi_evaluate(
      ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS r`);
  }
  async kpiTrend(auth: AuthContext, kpi: string, site?: string, cluster?: string) {
    await this.access.requireModuleView(auth, 'sites');
    return this.one(auth, Prisma.sql`SELECT kpi_trend(${kpi}::text,
      ${site ?? null}::uuid, ${cluster ?? null}::uuid, NULL::timestamptz,
      NULL::timestamptz) AS r`);
  }
  async kpiRunApprove(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one(auth, Prisma.sql`SELECT kpi_run_approve(${id}::uuid, ${b.reason}::text) AS r`);
  }
  async kpiCapacityWatch(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, 'sites');
    const b = parse(z.object({
      kpi_code: z.string().trim().min(1).max(60).optional(),
      limit: z.number().optional(),
      weeks: z.number().int().min(1).max(52).optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const { reason, ...payload } = b;
    return this.one(auth, Prisma.sql`SELECT kpi_capacity_watch(
      ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS r`);
  }
}

