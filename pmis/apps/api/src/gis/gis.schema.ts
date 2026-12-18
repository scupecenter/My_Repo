import { z } from 'zod';

/** ISDP-08 (migration 12308) request bodies. The database doors check the same rules again. */
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/);
const uuid = z.string().uuid();

export const gisNetworkSchema = z.object({
  id: uuid.optional(),
  project_code: code.optional(),
  project_id: uuid.nullable().optional(),
  code,
  name_en: z.string().trim().min(1).max(160),
  name_ar: z.string().trim().max(160).nullable().optional(),
  kind: z.enum(['network', 'coverage', 'backhaul', 'access', 'custom']).optional(),
  region_id: z.number().int().min(1).max(99).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  geometry: z.object({ type: z.enum(['Point', 'LineString', 'Polygon', 'MultiLineString', 'MultiPolygon']) })
    .passthrough().nullable().optional(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().min(-1000).max(1000).optional(),
}).strict();

export const gisAssignSchema = z.object({
  site_ids: z.array(uuid).min(1).max(500),
  role: z.enum(['hub', 'node', 'leaf', 'gateway']).optional(),
}).strict();

export const gisLayersSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  layers: z.array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/),
    name_en: z.string().trim().min(1).max(120),
    name_ar: z.string().trim().max(120).nullable().optional(),
    kind: z.enum(['networks', 'sites', 'tasks', 'geofence', 'routes', 'field', 'custom']),
    visible_default: z.boolean().optional(),
    min_zoom: z.number().int().min(0).max(19).optional(),
    max_zoom: z.number().int().min(0).max(19).optional(),
    opacity: z.number().min(0).max(1).optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    sort_order: z.number().int().min(-1000).max(1000).optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    is_active: z.boolean().optional(),
  }).strict()).max(50),
}).strict();

export const gisFieldCollectSchema = z.object({
  client_id: z.string().min(8).max(120),
  network_id: uuid.nullable().optional(),
  site_id: uuid,
  task_id: uuid.nullable().optional(),
  kind: z.enum(['point', 'coordinate_correction', 'inspection', 'note', 'photo_note']).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy_m: z.number().min(0).max(100000).nullable().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  captured_at: z.string().datetime().optional(),
}).strict();

export const gisFieldReviewSchema = z.object({
  state: z.enum(['reviewed', 'accepted', 'rejected']),
  note: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const gisAiDraftSchema = z.object({
  project_code: code.optional(),
  network_id: uuid.nullable().optional(),
  site_id: uuid.nullable().optional(),
  prompt: z.string().trim().min(3).max(2000),
}).strict();

export const gisAiDecideSchema = z.object({
  state: z.enum(['approved', 'rejected']),
}).strict();
