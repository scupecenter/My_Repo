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
import { buildAiDraft, geofenceStatus, gisCsv, navigationLink, orderStops, type GisStop, type GisSummary } from './gis.rules';
import { validateCoverage, validateSpatialPlan } from '../reports/contract-field-ai.rules';
import { mapQueryPlanErrors } from '../reports/report-ai-evidence.rules';

interface GisOverview {
  settings: Record<string, unknown> & { gis_provider?: string; gis_route_max_stops?: number; gis_geofence_radius_m?: number; route_link_url?: string };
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
    const ov = await this.one<GisOverview>(auth, Prisma.sql`SELECT gis_overview(${projectCode ?? null}::text) AS r`);
    // Deterministic GIS plan/coverage checks over the live overview itself:
    // the executor is this engine, never a model, and the coverage figure
    // declares its source, as-of and assumptions.
    const layerKeys = ov.layers.map((l) => {
      const o = (l ?? {}) as Record<string, unknown>;
      return String(o.key ?? o.code ?? o.name ?? '');
    }).filter(Boolean);
    const totalSites = ov.summary.assigned_sites + ov.summary.unassigned_sites;
    return { ...ov,
      spatial_plan_problems: validateSpatialPlan({ layers: layerKeys, filters: [],
        aggregation: 'count', executor: 'gis_engine', citation_required: true }),
      map_query_plan_problems: mapQueryPlanErrors({ layers: layerKeys, filters: {},
        citation_source: 'gis_overview', as_of: ov.as_of }),
      coverage_problems: validateCoverage({
        percent: totalSites ? Math.round((10000 * ov.summary.assigned_sites) / totalSites) / 100 : 0,
        source: 'gis_overview', as_of: ov.as_of,
        assumptions: ['assigned sites over assigned plus unassigned sites'],
        uncertainty_percent: 0, computed_by: 'gis_engine' }) };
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
      stops: ordered.map((s) => ({ ...s,
        geofence: geofenceStatus({ lat: s.lat, lon: s.lon }, { lat, lon },
          ov.settings.gis_geofence_radius_m ?? 500) })),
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
}
