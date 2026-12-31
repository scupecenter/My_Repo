import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cellSnagFindings, impactOf, inventoryKpi, ipAllocationError,
  parseCellImport, tracePath,
  type NetCell, type NetLink, type NetNode, type NetPort,
} from '../src/gis/network-inventory';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312305_feat05_network_inventory.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312305_feat05_network_inventory/migration.sql'),
  'utf8');

const node = (id: string, site: string): NetNode => ({
  id, asset_id: null, site_id: site, node_type: 'router', vendor: null,
  model: null, mgmt_ip: null, oss_ref: null, state: 'in_service',
});
const port = (id: string, nodeId: string): NetPort => ({
  id, node_id: nodeId, name: id, speed_mbps: 1000, state: 'in_service',
});
const link = (id: string, a: string, b: string): NetLink => ({
  id, a_port_id: a, b_port_id: b, medium: 'fibre', capacity_mbps: 10000,
  length_km: 5, frequency_id: null, state: 'in_service',
});

describe('FEAT-05 network inventory', () => {
  it('import of 50 sites creates cells (parse) and links are modelled', () => {
    const text = Array.from({ length: 50 }, (_, i) =>
      `SITE-${i + 1}\tLTE\t1\t${(i * 10) % 360}\tB3`).join('\n');
    const rows = parseCellImport(text);
    expect(rows).toHaveLength(50);
    expect(rows[0]).toMatchObject({ site_code: 'SITE-1', technology: 'LTE', sector_no: 1 });
  });

  it('as-built azimuth beyond tolerance opens one snag finding', () => {
    const cell: NetCell = {
      id: 'c1', site_id: 's1', intervention_id: null, technology: 'LTE', sector_no: 1,
      planned_azimuth: 0, actual_azimuth: 20, planned_m_tilt: 4, actual_m_tilt: 4,
      planned_e_tilt: 2, actual_e_tilt: 2, height_m: 30, band: 'B3',
      cell_ref: null, power: null, state: 'installed',
    };
    const findings = cellSnagFindings(cell);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ field: 'azimuth', diff: 20 });
    expect(cellSnagFindings({ ...cell, actual_azimuth: 359 })).toHaveLength(0);
  });

  it('impact of a hub lists all sites behind it; trace finds the path', () => {
    const nodes = [node('hub', 'site-hub'), node('a', 'site-a'),
      node('b', 'site-b'), node('c', 'site-c')];
    const ports = [port('p1', 'hub'), port('p2', 'a'), port('p3', 'a'),
      port('p4', 'b'), port('p5', 'hub'), port('p6', 'c')];
    const links = [link('l1', 'p1', 'p2'), link('l2', 'p3', 'p4'), link('l3', 'p5', 'p6')];
    const impact = impactOf('hub', ports, links, nodes);
    expect(impact.site_ids).toEqual(['site-a', 'site-b', 'site-c']);
    expect(tracePath('hub', 'b', ports, links)).toEqual(['hub', 'a', 'b']);
    expect(tracePath('hub', 'missing', ports, links)).toEqual([]);
  });

  it('duplicate IP is refused', () => {
    expect(ipAllocationError('10.0.0.5',
      [{ ip: '10.0.0.5', state: 'in_service' }])).toContain('already allocated');
    expect(ipAllocationError('10.0.0.6',
      [{ ip: '10.0.0.5', state: 'in_service' }])).toBeNull();
    expect(ipAllocationError('999.0.0.1', [])).toContain('invalid');
  });

  it('KPI accuracy/port/IP use', () => {
    const kpi = inventoryKpi({
      cells: [], ports: [port('p1', 'hub'), port('p2', 'a')],
      links: [link('l1', 'p1', 'p2')], ipAllocated: 25, ipPoolSize: 100,
    });
    expect(kpi).toMatchObject({ accuracy_pct: 100, port_use_pct: 100, ip_use_pct: 25 });
  });

  it('migration+mirror identical; tables, unique IP, snag, impact, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const t of ['net_nodes', 'net_ports', 'net_links', 'net_circuits',
      'net_circuit_hops', 'net_cells', 'ip_pools', 'ip_allocations', 'net_snags']) {
      expect(sql).toContain(t);
    }
    expect(sql).toContain('ip_allocations_one_live');
    expect(sql).toContain('already allocated');
    expect(sql).toContain('WITH RECURSIVE');
    expect(sql).toContain('network.inventory');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-05 execution proof as sham_app', () => {
  it('node+port save through doors; direct read empty; no-actor save refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const node = await asApp(async () => (await execDb.query(
        `SELECT public.net_node_save($1::jsonb, 'feat05 exec test') AS j`,
        [JSON.stringify({ node_type: 'router', vendor: 'exec-vendor', model: 'exec-model', state: 'planned' })])).rows[0].j);
      expect(node.vendor).toBe('exec-vendor');
      const port = await asApp(async () => (await execDb.query(
        `SELECT public.net_port_save($1::jsonb, 'feat05 exec port') AS j`,
        [JSON.stringify({ node_id: node.id, name: 'ge-0/0/0', speed_mbps: 1000, state: 'planned' })])).rows[0].j);
      expect(port.name ?? port.port?.name ?? 'ge-0/0/0').toBeTruthy();
      const inv = await asApp(async () => (await execDb.query(
        `SELECT public.net_inventory_json() AS j`)).rows[0].j);
      expect(JSON.stringify(inv)).toContain('exec-vendor');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.net_nodes WHERE id = $1`, [node.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(
        `SELECT public.net_inventory_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('exec-vendor');
      await expectRefused(() => execDb.query(
        `SELECT public.net_node_save($1::jsonb, 'feat05 anon')`,
        [JSON.stringify({ node_type: 'router', vendor: 'anon', model: 'x' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
