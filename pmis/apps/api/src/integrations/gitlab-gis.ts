/**
 * Connectors 51 + 60 (connectors69): the GitLab inbound adapter and the GIS
 * server client (WMS / WFS / ArcGIS REST).
 *
 * GitLab posts webhooks with the shared secret in the `X-Gitlab-Token`
 * header (a plain token comparison, not an HMAC); the secret is the sealed
 * framework credential, verified here in constant time before any write.
 * The connection test probes the provider's own `GET /api/v4/version`: a
 * 200 proves the server and reports its version, a 401 proves a GitLab
 * server that requires an API token for that endpoint (the webhook secret
 * itself is proved on every delivery, never sent to the provider).
 *
 * The GIS client fetches real capabilities from the configured server:
 * WMS `GetCapabilities`, WFS `GetCapabilities`, or the ArcGIS REST services
 * directory / service layers, always through the pinned-HTTPS transport
 * (resolve once, validate every address, no redirects, capped body). The
 * optional sealed token rides as a Bearer header (WMS/WFS) or the ArcGIS
 * `token` parameter. Nothing here invents a result: a layer list is parsed
 * from the provider's own answer, and a provider error is reported as one.
 */
import { timingSafeEqual } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

/** One outbound GET through an injectable transport (mock-HTTP in tests). */
export type GisTransport = (
  url: string,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>;

const MAX_BODY_BYTES = 2_000_000;

/** Default transport: pinned HTTPS only (SSRF / DNS-rebinding defence). */
export const pinnedTransport: GisTransport = async (url, headers) => {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`address refused: ${resolved.error}`);
  const r = await requestPinnedHttpsBody(resolved.target, {
    method: 'GET',
    headers,
    timeoutMs: 15_000,
    maxResponseBytes: MAX_BODY_BYTES,
  });
  return { status: r.status, body: r.body.toString('utf8') };
};

/**
 * Constant-time check of the `X-Gitlab-Token` header against the sealed
 * webhook secret. Missing/empty on either side is false, never an exception.
 */
export function verifyGitlabToken(secret: string | null | undefined, given: string | undefined): boolean {
  if (!secret || !given) return false;
  const a = Buffer.from(secret, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface GitlabEventSummary {
  event: string;
  objectKind: string | null;
  projectPath: string | null;
  projectId: number | null;
  ref: string | null;
  action: string | null;
}

/** The identifying fields of one GitLab delivery (push, merge request, pipeline, issue, note, tag). */
export function parseGitlabEvent(eventHeader: string | undefined, body: Record<string, unknown>): GitlabEventSummary {
  const project = (body.project ?? {}) as Record<string, unknown>;
  const attrs = (body.object_attributes ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  return {
    event: eventHeader?.trim() || str(body.object_kind) || 'unknown',
    objectKind: str(body.object_kind),
    projectPath: str(project.path_with_namespace),
    projectId: typeof project.id === 'number' ? project.id : null,
    ref: str(body.ref) ?? str(attrs.source_branch),
    action: str(attrs.action) ?? str(attrs.state),
  };
}

export interface GitlabProbe {
  ok: boolean;
  httpStatus: number | null;
  version: string | null;
  detail: string;
}

/**
 * Real GitLab reachability/version probe for the connection test:
 * `GET {base_url}/api/v4/version` (cloud gitlab.com or a self-hosted base).
 */
export async function gitlabVersionProbe(
  baseUrl: string,
  transport: GisTransport = pinnedTransport,
): Promise<GitlabProbe> {
  let url: string;
  try {
    url = new URL('/api/v4/version', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
  } catch {
    return { ok: false, httpStatus: null, version: null, detail: 'The GitLab base URL is not a valid URL.' };
  }
  let r: { status: number; body: string };
  try {
    r = await transport(url, { Accept: 'application/json' });
  } catch (e) {
    return { ok: false, httpStatus: null, version: null, detail: `GitLab could not be reached (${e instanceof Error ? e.message : 'network error'}).` };
  }
  if (r.status === 200) {
    let version: string | null = null;
    try {
      const parsed = JSON.parse(r.body) as Record<string, unknown>;
      version = typeof parsed.version === 'string' ? parsed.version : null;
    } catch { /* a 200 with a non-JSON body is still a GitLab answer; version stays unknown */ }
    return { ok: true, httpStatus: 200, version, detail: version ? `GitLab ${version} answered /api/v4/version.` : 'GitLab answered /api/v4/version.' };
  }
  if (r.status === 401) {
    return {
      ok: true, httpStatus: 401, version: null,
      detail: 'GitLab answered /api/v4/version with 401 (an API token is required for the version endpoint); the webhook secret is verified on every delivery.',
    };
  }
  return { ok: false, httpStatus: r.status, version: null, detail: `GitLab answered ${r.status} on /api/v4/version; check the base URL.` };
}

export type GisProtocol = 'wms' | 'wfs' | 'arcgis';

export interface GisLayer { name: string; title: string | null }

export interface GisResult {
  ok: boolean;
  protocol: GisProtocol;
  httpStatus: number | null;
  serviceTitle: string | null;
  layers: GisLayer[];
  detail: string;
}

/** The capabilities/services URL for one protocol, token applied for ArcGIS only. */
export function gisRequestUrl(baseUrl: string, protocol: GisProtocol, token?: string | null): string {
  const u = new URL(baseUrl);
  if (protocol === 'wms') {
    u.searchParams.set('service', 'WMS');
    u.searchParams.set('request', 'GetCapabilities');
    u.searchParams.set('version', '1.3.0');
  } else if (protocol === 'wfs') {
    u.searchParams.set('service', 'WFS');
    u.searchParams.set('request', 'GetCapabilities');
    u.searchParams.set('version', '2.0.0');
  } else {
    u.searchParams.set('f', 'json');
    if (token) u.searchParams.set('token', token);
  }
  return u.toString();
}

const decodeXml = (s: string): string => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

/** First `<Tag>text</Tag>` (namespace prefix tolerated) inside one block. */
function xmlTag(block: string, tag: string): string | null {
  const m = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[A-Za-z0-9_-]+:)?${tag}>`).exec(block);
  return m?.[1] ? decodeXml(m[1]) : null;
}

/** Every `<Tag>...</Tag>` block (namespace prefix tolerated), non-nested scan. */
function xmlBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?${tag}>`, 'g');
  return [...xml.matchAll(re)].map((m) => m[1] ?? '');
}

/** WMS GetCapabilities: named layers with their titles, plus the service title. */
export function parseWmsCapabilities(xml: string): { serviceTitle: string | null; layers: GisLayer[] } {
  const service = xmlBlocks(xml, 'Service')[0] ?? '';
  const layers: GisLayer[] = [];
  // Layers nest: a layer's own Name/Title precede its child layers, so scan
  // each segment from a <Layer> opening to the next layer boundary.
  const segments = xml.split(/<(?:[A-Za-z0-9_-]+:)?Layer(?:\s[^>]*)?>/).slice(1);
  for (const segment of segments) {
    const own = segment.split(/<\/(?:[A-Za-z0-9_-]+:)?Layer>/)[0] ?? '';
    const name = xmlTag(own, 'Name');
    if (name) layers.push({ name, title: xmlTag(own, 'Title') });
  }
  return { serviceTitle: xmlTag(service, 'Title'), layers };
}

/** WFS GetCapabilities: feature types with their titles, plus the service title. */
export function parseWfsCapabilities(xml: string): { serviceTitle: string | null; layers: GisLayer[] } {
  const identification = xmlBlocks(xml, 'ServiceIdentification')[0] ?? xmlBlocks(xml, 'Service')[0] ?? '';
  const layers: GisLayer[] = [];
  for (const block of xmlBlocks(xml, 'FeatureType')) {
    const name = xmlTag(block, 'Name');
    if (name) layers.push({ name, title: xmlTag(block, 'Title') });
  }
  return { serviceTitle: xmlTag(identification, 'Title'), layers };
}

/**
 * ArcGIS REST JSON: a services directory (`services[]` + `folders[]`), one
 * MapServer/FeatureServer (`layers[]`), or an error envelope (`error`).
 */
export function parseArcGis(body: string): { serviceTitle: string | null; layers: GisLayer[]; error: string | null } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return { serviceTitle: null, layers: [], error: 'The ArcGIS answer is not JSON.' };
  }
  const err = parsed.error as Record<string, unknown> | undefined;
  if (err) {
    return { serviceTitle: null, layers: [], error: `ArcGIS error ${String(err.code ?? '')}: ${String(err.message ?? 'unknown')}`.trim() };
  }
  const layers: GisLayer[] = [];
  if (Array.isArray(parsed.layers)) {
    for (const l of parsed.layers as Record<string, unknown>[]) {
      if (typeof l.name === 'string') layers.push({ name: l.name, title: typeof l.id === 'number' ? `layer ${l.id}` : null });
    }
  }
  if (Array.isArray(parsed.services)) {
    for (const s of parsed.services as Record<string, unknown>[]) {
      if (typeof s.name === 'string') layers.push({ name: s.name, title: typeof s.type === 'string' ? s.type : null });
    }
  }
  if (Array.isArray(parsed.folders)) {
    for (const f of parsed.folders as unknown[]) {
      if (typeof f === 'string') layers.push({ name: f, title: 'folder' });
    }
  }
  const title = typeof parsed.mapName === 'string' && parsed.mapName
    ? parsed.mapName
    : typeof parsed.serviceDescription === 'string' && parsed.serviceDescription
      ? parsed.serviceDescription
      : null;
  return { serviceTitle: title, layers, error: null };
}

/**
 * Fetch the real layer/service list from the configured GIS server. The
 * result is the provider's own data; a refusal, an exception report or an
 * empty capabilities document is reported as a failure with its detail.
 */
export async function fetchGisLayers(
  input: { baseUrl: string; protocol: GisProtocol; token?: string | null },
  transport: GisTransport = pinnedTransport,
): Promise<GisResult> {
  const fail = (httpStatus: number | null, detail: string): GisResult => ({
    ok: false, protocol: input.protocol, httpStatus, serviceTitle: null, layers: [], detail,
  });
  let url: string;
  try {
    url = gisRequestUrl(input.baseUrl, input.protocol, input.token);
  } catch {
    return fail(null, 'The GIS base URL is not a valid URL.');
  }
  const headers: Record<string, string> = {
    Accept: input.protocol === 'arcgis' ? 'application/json' : 'application/xml, text/xml',
  };
  if (input.token && input.protocol !== 'arcgis') headers.Authorization = `Bearer ${input.token}`;
  let r: { status: number; body: string };
  try {
    r = await transport(url, headers);
  } catch (e) {
    return fail(null, `The GIS server could not be reached (${e instanceof Error ? e.message : 'network error'}).`);
  }
  if (r.status < 200 || r.status >= 300) {
    return fail(r.status, `The GIS server answered ${r.status}${r.status === 401 || r.status === 403 ? '; check the sealed token' : ''}.`);
  }
  if (input.protocol === 'arcgis') {
    const parsed = parseArcGis(r.body);
    if (parsed.error) return fail(r.status, parsed.error);
    if (parsed.layers.length === 0) return fail(r.status, 'ArcGIS answered with no services or layers at this URL.');
    return {
      ok: true, protocol: input.protocol, httpStatus: r.status,
      serviceTitle: parsed.serviceTitle, layers: parsed.layers,
      detail: `ArcGIS returned ${parsed.layers.length} service(s)/layer(s).`,
    };
  }
  if (/ServiceException|ExceptionReport/.test(r.body)) {
    const text = xmlTag(r.body, 'ServiceException') ?? xmlTag(r.body, 'ExceptionText');
    return fail(r.status, `${input.protocol.toUpperCase()} exception from the server${text ? `: ${text}` : ''}.`);
  }
  const parsed = input.protocol === 'wms' ? parseWmsCapabilities(r.body) : parseWfsCapabilities(r.body);
  if (parsed.layers.length === 0) {
    return fail(r.status, `${input.protocol.toUpperCase()} GetCapabilities returned no ${input.protocol === 'wms' ? 'named layers' : 'feature types'}; check the base URL and protocol.`);
  }
  return {
    ok: true, protocol: input.protocol, httpStatus: r.status,
    serviceTitle: parsed.serviceTitle, layers: parsed.layers,
    detail: `${input.protocol.toUpperCase()} GetCapabilities returned ${parsed.layers.length} ${input.protocol === 'wms' ? 'layer(s)' : 'feature type(s)'}.`,
  };
}
