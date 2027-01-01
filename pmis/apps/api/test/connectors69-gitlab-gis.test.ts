import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fetchGisLayers, gitlabVersionProbe, parseGitlabEvent, verifyGitlabToken,
  type GisTransport,
} from '../src/integrations/gitlab-gis';
import { connectorTemplate, templateMissing } from '../src/integrations/framework/connector-templates';

/** Connectors69 rows 51 (GitLab) + 60 (GIS server): mock-HTTP, no network. */

const mock = (handler: (url: string, headers: Record<string, string>) => { status: number; body: string }) => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const transport: GisTransport = async (url, headers) => {
    calls.push({ url, headers });
    return handler(url, headers);
  };
  return { transport, calls };
};

describe('GitLab adapter (row 51)', () => {
  it('verifies X-Gitlab-Token in constant time shape: exact only', () => {
    expect(verifyGitlabToken('s3cret-token-value', 's3cret-token-value')).toBe(true);
    expect(verifyGitlabToken('s3cret-token-value', 's3cret-token-valuf')).toBe(false);
    expect(verifyGitlabToken('s3cret-token-value', 'short')).toBe(false);
    expect(verifyGitlabToken('s3cret-token-value', undefined)).toBe(false);
    expect(verifyGitlabToken(null, 's3cret-token-value')).toBe(false);
    expect(verifyGitlabToken('', '')).toBe(false);
  });

  it('summarises a merge-request delivery', () => {
    const s = parseGitlabEvent('Merge Request Hook', {
      object_kind: 'merge_request',
      project: { id: 42, path_with_namespace: 'telecom/alm' },
      object_attributes: { action: 'open', source_branch: 'feature/x' },
    });
    expect(s).toEqual({
      event: 'Merge Request Hook', objectKind: 'merge_request',
      projectPath: 'telecom/alm', projectId: 42, ref: 'feature/x', action: 'open',
    });
  });

  it('probes /api/v4/version on the configured (self-hosted) base', async () => {
    const { transport, calls } = mock(() => ({ status: 200, body: '{"version":"17.4.1","revision":"abc"}' }));
    const probe = await gitlabVersionProbe('https://gitlab.example.com', transport);
    expect(calls[0]?.url).toBe('https://gitlab.example.com/api/v4/version');
    expect(probe).toMatchObject({ ok: true, httpStatus: 200, version: '17.4.1' });
  });

  it('a 401 version answer is a reachable GitLab, a 404 is not', async () => {
    const unauthorized = mock(() => ({ status: 401, body: '{"message":"401 Unauthorized"}' }));
    expect(await gitlabVersionProbe('https://gitlab.com', unauthorized.transport))
      .toMatchObject({ ok: true, httpStatus: 401 });
    const missing = mock(() => ({ status: 404, body: 'not found' }));
    expect(await gitlabVersionProbe('https://example.com', missing.transport))
      .toMatchObject({ ok: false, httpStatus: 404 });
  });
});

const WMS_XML = `<?xml version="1.0"?>
<WMS_Capabilities version="1.3.0"><Service><Name>WMS</Name><Title>Telecom GIS</Title></Service>
<Capability><Layer><Title>Root</Title>
<Layer queryable="1"><Name>towers</Name><Title>Telecom towers</Title></Layer>
<Layer queryable="1"><Name>fiber_routes</Name><Title>Fiber routes</Title>
<Layer queryable="1"><Name>fiber_nodes</Name><Title>Fiber nodes</Title></Layer></Layer>
</Layer></Capability></WMS_Capabilities>`;

const WFS_XML = `<?xml version="1.0"?>
<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:ows="http://www.opengis.net/ows/1.1">
<ows:ServiceIdentification><ows:Title>Feature service</ows:Title></ows:ServiceIdentification>
<wfs:FeatureTypeList>
<wfs:FeatureType><wfs:Name>gis:sites</wfs:Name><wfs:Title>Sites</wfs:Title></wfs:FeatureType>
<wfs:FeatureType><wfs:Name>gis:links</wfs:Name><wfs:Title>Links</wfs:Title></wfs:FeatureType>
</wfs:FeatureTypeList></wfs:WFS_Capabilities>`;

describe('GIS client (row 60)', () => {
  it('fetches and parses WMS GetCapabilities layers (nested included)', async () => {
    const { transport, calls } = mock(() => ({ status: 200, body: WMS_XML }));
    const r = await fetchGisLayers({ baseUrl: 'https://gis.example.com/wms', protocol: 'wms' }, transport);
    expect(calls[0]?.url).toContain('service=WMS');
    expect(calls[0]?.url).toContain('request=GetCapabilities');
    expect(r.ok).toBe(true);
    expect(r.serviceTitle).toBe('Telecom GIS');
    expect(r.layers).toEqual([
      { name: 'towers', title: 'Telecom towers' },
      { name: 'fiber_routes', title: 'Fiber routes' },
      { name: 'fiber_nodes', title: 'Fiber nodes' },
    ]);
  });

  it('fetches WFS feature types and sends the sealed token as Bearer', async () => {
    const { transport, calls } = mock(() => ({ status: 200, body: WFS_XML }));
    const r = await fetchGisLayers(
      { baseUrl: 'https://gis.example.com/wfs', protocol: 'wfs', token: 'sealed-token' }, transport);
    expect(calls[0]?.headers.Authorization).toBe('Bearer sealed-token');
    expect(r.layers.map((l) => l.name)).toEqual(['gis:sites', 'gis:links']);
    expect(r.serviceTitle).toBe('Feature service');
  });

  it('reads the ArcGIS services directory and a MapServer layer list', async () => {
    const directory = mock(() => ({
      status: 200,
      body: JSON.stringify({ folders: ['Telecom'], services: [{ name: 'Telecom/Towers', type: 'MapServer' }] }),
    }));
    const r1 = await fetchGisLayers(
      { baseUrl: 'https://gis.example.com/arcgis/rest/services', protocol: 'arcgis', token: 'sealed-token' },
      directory.transport);
    expect(directory.calls[0]?.url).toContain('f=json');
    expect(directory.calls[0]?.url).toContain('token=sealed-token');
    expect(r1.layers).toEqual([
      { name: 'Telecom/Towers', title: 'MapServer' },
      { name: 'Telecom', title: 'folder' },
    ]);
    const service = mock(() => ({
      status: 200,
      body: JSON.stringify({ mapName: 'Towers', layers: [{ id: 0, name: 'Towers' }, { id: 1, name: 'Sectors' }] }),
    }));
    const r2 = await fetchGisLayers(
      { baseUrl: 'https://gis.example.com/arcgis/rest/services/Telecom/Towers/MapServer', protocol: 'arcgis' },
      service.transport);
    expect(r2.serviceTitle).toBe('Towers');
    expect(r2.layers.map((l) => l.name)).toEqual(['Towers', 'Sectors']);
  });

  it('provider refusals and exception reports are failures, never invented layers', async () => {
    const refused = mock(() => ({ status: 403, body: 'forbidden' }));
    const r1 = await fetchGisLayers({ baseUrl: 'https://gis.example.com/wms', protocol: 'wms' }, refused.transport);
    expect(r1).toMatchObject({ ok: false, httpStatus: 403, layers: [] });
    const exception = mock(() => ({
      status: 200,
      body: '<ServiceExceptionReport><ServiceException>Unknown layer</ServiceException></ServiceExceptionReport>',
    }));
    const r2 = await fetchGisLayers({ baseUrl: 'https://gis.example.com/wms', protocol: 'wms' }, exception.transport);
    expect(r2.ok).toBe(false);
    expect(r2.detail).toContain('Unknown layer');
    const arcError = mock(() => ({ status: 200, body: '{"error":{"code":499,"message":"Token Required"}}' }));
    const r3 = await fetchGisLayers({ baseUrl: 'https://gis.example.com/arcgis/rest/services', protocol: 'arcgis' }, arcError.transport);
    expect(r3.ok).toBe(false);
    expect(r3.detail).toContain('Token Required');
  });
});

describe('connector templates (rows 51+60)', () => {
  it('GitLab: cloud/self-hosted, sealed webhook secret required, OFF by default', () => {
    const t = connectorTemplate('gitlab')!;
    expect(t.deployment_modes).toEqual(['cloud', 'self_hosted']);
    expect(t.default_enabled).toBe(false);
    expect(t.required_config).toEqual(['base_url']);
    expect(t.secret_fields).toEqual(['webhook_secret']);
    expect(templateMissing(t, { base_url: 'https://gitlab.com' }, [])).toEqual(['webhook_secret']);
    expect(templateMissing(t, { base_url: 'https://gitlab.com' }, ['webhook_secret'])).toEqual([]);
    expect(t.runtime?.test_route).toBe('/settings/integrations/connections/gitlab/test');
  });

  it('GIS: protocol required, token optional and sealed, OFF by default', () => {
    const t = connectorTemplate('gis_server')!;
    expect(t.default_enabled).toBe(false);
    expect(t.required_config).toEqual(['base_url', 'gis_protocol']);
    expect(t.secret_fields).toEqual([]);
    expect(t.optional_secret_fields).toEqual(['token']);
    expect(templateMissing(t, { base_url: 'https://gis.example.com/wms', gis_protocol: 'wms' }, [])).toEqual([]);
    expect(t.runtime?.test_route).toBe('/settings/integrations/connections/gis_server/test');
  });

  it('the migration mirror is identical and the writer is context-gated', () => {
    const root = join(__dirname, '..', '..', '..');
    const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202701010230_connectors69_gitlab_gis', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db', 'sql', '202701010230_connectors69_gitlab_gis.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain("app_ctx() ->> 'job' IS DISTINCT FROM 'gitlab_webhook'");
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).not.toContain('USING (true)');
  });
});
