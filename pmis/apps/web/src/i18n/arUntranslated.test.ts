import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import { flat } from './arOrphans.test';

/**
 * CI guard: an Arabic value with Latin words and no Arabic letters is an untranslated text. The values below are kept on purpose (standard acronyms,
 * code names and the product name, which Arabic readers see in Latin). A new one fails here: translate it, or add its key to the list with the reason.
 */
const KEPT = new Set([
  'app.name', 'grid.sla', 'np.cat_sla', 'scope.col_sla', // product name, SLA
  'settings.tab_ddl', 'dash.tabs.pmo', 'dashSettings.tab_pmo', // DDL, PMO
  'dash.delay.type.gecol', 'dash.delay.type.hlc', // organisation acronyms kept as written
  'alertsOverview.sla.title', 'partyTypeMap.types.hlc', // SLA and HLC, acronyms kept as written like grid.sla and dash.delay.type.hlc
  'dash.format.csv', 'mi.col_hash', 'outbound.kind_webhook', // file format, hash name, webhook
  'dash.ops.ptw_check.jsa_tra', 'dash.ops.ptw_check.loto', // safety acronyms
  'weatherSettings.p_open_meteo', 'weatherSettings.p_met_no', // weather provider names, kept as written
]);
function get(o: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((a, k) => (typeof a === 'object' && a !== null ? (a as Record<string, unknown>)[k] : undefined), o);
}
describe('Arabic values without Arabic letters', () => {
  it('are only the kept acronyms and names', () => {
    const found = flat(ar).filter((k) => {
      const v = get(ar, k);
      if (typeof v !== 'string') return false;
      const t = v.replace(/\{\{[^}]*\}\}/g, '').replace(/https?:\/\/\S+|[A-Za-z0-9_./-]+@[A-Za-z0-9.-]+/g, '');
      return /[A-Za-z]{3,}/.test(t) && !/[\u0600-\u06FF]/.test(t);
    });
    expect(found.filter((k) => !KEPT.has(k))).toEqual([]);
  });
});
