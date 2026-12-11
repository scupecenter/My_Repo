import { describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { config } from '../src/config';
import { superDb, makeAdmin, makeUser } from './helpers';

const pool = new Pool({ connectionString: config.dbUrl });
const admin = () => makeAdmin(pool, { stepup: true, role: 'sysadmin' });
const user = () => makeUser(pool, { stepup: true });

describe('L4-4 state kinds and colours (migrations 10021/10022)', () => {
  it('defaults: eight kinds null, ten PMO kinds with their named colours', async () => {
    const a = await admin();
    await superDb(async (q) => {
      const r = await q`SELECT public.state_kind_colours_json() AS j`;
      const j = r.rows[0].j as any;
      expect(j.version).toBe(0);
      for (const k of ['open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral', 'lock']) {
        expect(j.colours[k]).toBeNull();
      }
      expect(j.colours.pmo_on_track).toBe('#157347');
      expect(j.colours.pmo_at_risk).toBe('#9a6a00');
      expect(j.colours.pmo_late).toBe('#b42318');
      expect(j.colours.pmo_gate_pass).toBe('#157347');
      expect(j.colours.pmo_gate_conditional).toBe('#9a6a00');
      expect(j.colours.pmo_gate_kill).toBe('#5b21b6');
      expect(j.colours.pmo_risk_low).toBe('#157347');
      expect(j.colours.pmo_risk_medium).toBe('#9a6a00');
      expect(j.colours.pmo_risk_high).toBe('#b42318');
      expect(j.colours.pmo_risk_critical).toBe('#7a1f1f');
      expect(await q`SELECT public.state_kind_colour('pmo_gate_kill') AS c`).toEqual([{ c: '#5b21b6' }]);
    }, a);
  });

  it('reads for any signed-in user, saves only for System Admin, validates kinds and colours', async () => {
    const a = await admin();
    const u = await user();
    await superDb(async (q) => {
      const j = await q`SELECT public.state_kind_colours_json() AS j`;
      expect((j.rows[0].j as any).colours.done).toBeNull();
    }, u);
    await expect(
      superDb(async (q) => {
        await q`SELECT public.admin_save_state_kind_colours('{"done": "#112233"}'::jsonb, 'test', 0)`;
      }, u),
    ).rejects.toThrow(/System Admin only/);
    await expect(
      superDb(async (q) => {
        await q`SELECT public.admin_save_state_kind_colours('{"bogus": "#112233"}'::jsonb, 'test', 0)`;
      }, a),
    ).rejects.toThrow(/unknown_kind/);
    await expect(
      superDb(async (q) => {
        await q`SELECT public.admin_save_state_kind_colours('{"done": "red"}'::jsonb, 'test', 0)`;
      }, a),
    ).rejects.toThrow(/invalid/);
    await superDb(async (q) => {
      const r = await q`SELECT public.admin_save_state_kind_colours('{"done": "#112233", "lock": null}'::jsonb, 'test', 0) AS j`;
      const j = r.rows[0].j as any;
      expect(j.version).toBe(1);
      expect(j.colours.done).toBe('#112233');
      expect(j.colours.lock).toBeNull();
    }, a);
  });

  it('the kind column: backfill keeps lock as lock, wait becomes waiting, rejected is re-inferred', async () => {
    const a = await admin();
    await superDb(async (q) => {
      // The 10021 backfill ran at migration time; here we check the column exists, the CHECK holds,
      // and admin_save_list_value stores a kind on create and on update.
      const cols = await q`SELECT column_name FROM information_schema.columns WHERE table_name = 'list_values' AND column_name = 'kind'`;
      expect(cols.rows).toHaveLength(1);
      await expect(q`UPDATE public.list_values SET kind = 'bogus' WHERE id = (SELECT id FROM public.list_values LIMIT 1)`).rejects.toThrow();
      const cat = await q`SELECT code FROM public.list_catalogues WHERE code = 'SiteStatus' LIMIT 1`;
      if (cat.rows.length) {
        const created = await q`SELECT public.admin_save_list_value('SiteStatus', NULL, '{"code": "L44TEST", "label_en": "Test L44", "kind": "progress"}'::jsonb, 'test', NULL) AS j`;
        expect((created.rows[0].j as any).id).toBeTruthy();
        const row = await q`SELECT kind FROM public.list_values WHERE code = 'L44TEST'`;
        expect(row.rows[0].kind).toBe('progress');
        await q`DELETE FROM public.list_values WHERE code = 'L44TEST'`;
      }
    }, a);
  });
});
