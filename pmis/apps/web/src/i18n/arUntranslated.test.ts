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
  'alertsOverview.sla.title', // SLA, acronym kept as written like grid.sla
  'field.qc_snag', 'field.qc_ncr', 'ffset.qc_kcp', 'ffset.qc_smart_qc',
  'salesReadiness.key_ph', 'palette.shortcut_palette', 'palette.shortcut_ask', 'np.ch_webhook',
  'dash.index.spi.name', 'dash.index.cpi.name', 'dash.ops.quality_qc_kinds', 'portfolio.spi',
  'bifeed.guide_powerbi_t', 'bifeed.guide_excel_t', 'bifeed.guide_tableau_t', 'bifeed.guide_metabase_t',
  'bifeed.guide_superset_t', 'bifeed.guide_grafana_t', 'bifeed.guide_looker_t', 'dq.trend_scope_pmo',
  'mailbox.provider_imap', 'masking.field_ph', 'aiset.ask_surface_connect', 'engines.orchestration.layer_pmis',
  'engines.orchestration.layer_pmo', 'engines.orchestration.layer_both', 'coverage.kind_api', 'coverage.kind_sql',
  'ai48.mobile_panel', 'pmo_wbs.obs_cbs_rbs_wps', 'pmoBaseline.project_ids_ph', 'plc22.mobile_panel',
  'pmoExportSet.default_format_pdf', 'pmoExportSet.default_format_xlsx', 'pmoExportSet.default_format_docx', 'pmoExportSet.default_format_png', // acronyms, product names, placeholders and format names kept as written (baseline on main 2026-12-16)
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
      if (/^[A-Z][A-Z0-9]*$/.test(t.trim())) return false; // a lone all-caps acronym is kept as written
    return /[A-Za-z]{3,}/.test(t) && !/[\u0600-\u06FF]/.test(t);
    });
    expect(found.filter((k) => !KEPT.has(k))).toEqual([]);
  });
});
