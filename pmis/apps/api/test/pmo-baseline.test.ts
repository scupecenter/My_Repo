import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  actualsSummarySchema,
  baselineVersionSchema,
  baselineVersionsResponseSchema,
  countersSchema,
  evmStatusSchema,
  financialPeriodsResponseSchema,
  pmoBaselineStatusSchema,
  rollupResponseSchema,
  scenariosResponseSchema,
} from "../src/pmo-baseline/pmo-baseline.schema";

/**
 * PMO bundle J-3 (migrations 9680-9686): the baseline and measurement API (chosen writer with
 * cut-off date, cost matching and the earned-value gate, financial periods, the "unavailable"
 * state, the timesheet actuals feed, the shared scenario identity, settings and counters). Pure
 * checks, no database: the service is a thin wrapper over the guarded database writers, and the
 * migrations carry the logic. The checks pin the contract: every migration has its byte-identical
 * db/sql mirror, every table is FORCE RLS with the backstop trigger and definer-only writes, the
 * cut-off date is required before approval, earned value is never a misleading zero, the rollup
 * takes any number of project ids, and the J-1 dependency is recorded, not hidden.
 */
const root = join(__dirname, "..", "..", "..");
const src = (f: string) => readFileSync(join(root, "apps", "api", "src", "pmo-baseline", f), "utf8");
const svc = src("pmo-baseline.service.ts");
const ctl = src("pmo-baseline.controller.ts");
const mig = (n: string) =>
  readFileSync(join(root, "apps", "api", "prisma", "migrations", n, "migration.sql"), "utf8");
const mirror = (n: string) => readFileSync(join(root, "db", "sql", `${n}.sql`), "utf8");
const openapi = readFileSync(join(root, "contracts", "openapi.yaml"), "utf8");
const schemaDts = readFileSync(join(root, "apps", "web", "src", "api", "schema.d.ts"), "utf8");
const prisma = readFileSync(join(root, "apps", "api", "prisma", "schema.prisma"), "utf8");
const appModule = readFileSync(join(root, "apps", "api", "src", "app.module.ts"), "utf8");
const pmoArea = readFileSync(join(root, "apps", "api", "src", "pmo", "pmo-area.providers.ts"), "utf8");
const settingsTsx = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "Settings.tsx"), "utf8");
const settingsTabs = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "settingsTabs.ts"), "utf8");
const whereUsed = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "settingsWhereUsed.ts"), "utf8");
const realApi = readFileSync(join(root, "apps", "web", "src", "mocks", "realApi.ts"), "utf8");
// The settings mock state split into handlers.settings.state.ts; the wiring lives across both files.
const handlers = readFileSync(join(root, "apps", "web", "src", "mocks", "handlers.settings.ts"), "utf8")
  + readFileSync(join(root, "apps", "web", "src", "mocks", "handlers.settings.state.ts"), "utf8");
const en = readFileSync(join(root, "apps", "web", "src", "i18n", "en.json"), "utf8");
const ar = readFileSync(join(root, "apps", "web", "src", "i18n", "ar.json"), "utf8");
const handover = readFileSync(join(root, "HANDOVER.md"), "utf8");
const dataReset = readFileSync(join(root, "docs", "ops", "data-reset.md"), "utf8");
const relations = readFileSync(join(root, "docs", "reference", "relations-map.md"), "utf8");
const spec = readFileSync(join(root, "docs", "specs", "pmo-bundle-j3-baseline-measurement.md"), "utf8");
const page = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "PmoBaselineSettings.tsx"), "utf8");
const client = readFileSync(join(root, "apps", "web", "src", "api", "pmoBaseline.ts"), "utf8");

const MIGRATIONS = [
  "9680_baseline_writer_cutoff",
  "9681_baseline_cost_match_evm",
  "9682_financial_periods",
  "9683_evm_availability",
  "9684_timesheet_actuals",
  "9685_scenario_identity",
  "9686_baseline_settings_counters",
];

const FUNCTIONS = [
  "pmo_baseline_cfg()",
  "pmo_baseline_scope(boolean)",
  "baseline_versions_json()",
  "baseline_version_json(uuid)",
  "baseline_create_draft(text,text,date,uuid,text)",
  "baseline_entry_save(uuid,uuid,text,date,text)",
  "baseline_version_approve(uuid,text,date)",
  "pmo_labour_actual(uuid,text,date)",
  "baseline_cost_save(uuid,uuid,text,numeric,text)",
  "pmo_baseline_cost_match(uuid,text)",
  "pmo_evm_status(uuid)",
  "pmo_financial_period_match(date,text)",
  "pmo_financial_periods_json()",
  "pmo_financial_period_json(uuid)",
  "pmo_financial_period_save(text,text,date,date,text,text)",
  "pmo_financial_period_close(uuid,text)",
  "pmo_evm_availability(uuid)",
  "pmo_task_progress(uuid)",
  "pmo_person_rate_save(uuid,numeric,text,text)",
  "pmo_task_actuals(uuid)",
  "pmo_actuals_summary(uuid)",
  "pmo_scenarios_json()",
  "pmo_scenario_json(uuid)",
  "pmo_scenario_create(text,text,text,text)",
  "pmo_scenario_link(uuid,text,text,text)",
  "pmo_scenario_set_status(uuid,text,text)",
  "pmo_baseline_counters()",
  "pmo_baseline_rollup(uuid[])",
];

const ROUTES: [string, string][] = [
  ["get", "/pmo-baseline/status"],
  ["get", "/pmo-baseline/versions"],
  ["get", "/pmo-baseline/versions/:id"],
  ["post", "/pmo-baseline/versions/draft"],
  ["post", "/pmo-baseline/versions/:id/entries"],
  ["post", "/pmo-baseline/versions/:id/approve"],
  ["post", "/pmo-baseline/versions/:id/costs"],
  ["post", "/pmo-baseline/versions/:id/match-costs"],
  ["get", "/pmo-baseline/evm/:site_id"],
  ["get", "/pmo-baseline/evm/:site_id/availability"],
  ["get", "/pmo-baseline/progress/:site_id"],
  ["get", "/pmo-baseline/actuals/:site_id"],
  ["get", "/pmo-baseline/periods"],
  ["get", "/pmo-baseline/periods/match"],
  ["post", "/pmo-baseline/periods"],
  ["post", "/pmo-baseline/periods/:id/close"],
  ["post", "/pmo-baseline/person-rates"],
  ["get", "/pmo-baseline/scenarios"],
  ["get", "/pmo-baseline/scenarios/:id"],
  ["post", "/pmo-baseline/scenarios"],
  ["post", "/pmo-baseline/scenarios/:id/links"],
  ["post", "/pmo-baseline/scenarios/:id/status"],
  ["get", "/pmo-baseline/counters"],
  ["post", "/pmo-baseline/rollup"],
];

describe("pmo-baseline migrations", () => {
  it("every migration has its byte-identical mirror, ends with a newline, and deletes nothing", () => {
    for (const n of MIGRATIONS) {
      const m = mig(n);
      expect(m, n).toBe(mirror(n));
      expect(m.endsWith("\n"), n).toBe(true);
      const codeOnly = m.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
      for (const bad of ["DROP TABLE", "DROP DATABASE", "TRUNCATE TABLE"]) {
        expect(codeOnly, `${n} contains ${bad}`).not.toContain(bad);
      }
    }
  });

  it("every new table is FORCE RLS with a select policy and the backstop trigger", () => {
    const tables: Record<string, string> = {
      pmo_baseline_costs: "9681_baseline_cost_match_evm",
      pmo_baseline_cost_matches: "9681_baseline_cost_match_evm",
      pmo_financial_periods: "9682_financial_periods",
      pmo_person_rates: "9684_timesheet_actuals",
      pmo_scenarios: "9685_scenario_identity",
      pmo_scenario_refs: "9685_scenario_identity",
    };
    for (const [t, n] of Object.entries(tables)) {
      const m = mig(n);
      expect(m, `${n} ${t} RLS`).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(m, `${n} ${t} FORCE RLS`).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY;`);
      expect(m, `${n} ${t} policy`).toContain(`CREATE POLICY rls_select ON public.${t} FOR SELECT USING (`);
      expect(m, `${n} ${t} backstop`).toContain(
        `CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.${t} FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();`,
      );
      expect(m, `${n} ${t} definer`).toContain(`TO pmis_definer;`);
      expect(m, `${n} ${t} reset owner`).toContain(`TO pmis_reset_owner;`);
    }
  });

  it("every function is defined, owned by the definer, and revoked from PUBLIC", () => {
    const all = MIGRATIONS.map(mig).join("\n");
    for (const f of FUNCTIONS) {
      const name = f.slice(0, f.indexOf("("));
      expect(all, f).toContain(`FUNCTION public.${name}(`);
      expect(all, f).toContain(`'${f}'`);
    }
    expect(all).toContain("REVOKE ALL ON FUNCTION public.pmo_baseline_scope(boolean) FROM pmis_app;");
  });

  it("the writer carries the cut-off date and the project interface, and approve requires the cut-off", () => {
    const m = mig("9680_baseline_writer_cutoff");
    expect(m).toContain("ALTER TABLE public.baseline_versions ADD COLUMN IF NOT EXISTS cut_off_date date;");
    expect(m).toContain("ALTER TABLE public.baseline_versions ADD COLUMN IF NOT EXISTS project_id uuid;");
    expect(m).toContain("baseline_create_draft(p_label text, p_reason text, p_cut_off_date date, p_project_id uuid, p_seed text)");
    expect(m).toContain("A cut-off date is required before approval.");
    expect(m).toContain("A project-scoped draft needs the project object of bundle J-1");
    expect(m).toContain("LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;");
    expect(m).toContain("A milestone date must not be earlier than the previous milestone date.");
    expect(m).toContain("seeded from the latest approved version");
    expect(m).toContain("baseline_proposal(s.id)");
  });

  it("the EVM gate needs an approved baseline and a matching, and never publishes a misleading zero", () => {
    const m = mig("9681_baseline_cost_match_evm");
    expect(m).toContain("Earned value is NOT declared valid until an approved baseline and a matching");
    expect(m).toContain("'no_approved_baseline'");
    expect(m).toContain("'no_cost_match'");
    expect(m).toContain("'labour_cost_incomplete'");
    expect(m).toContain("labour_cost_complete");
    expect(m).toContain("The version has no cut-off date, so there is no data date to match against.");
  });

  it("period matching never consults ERP, and the rollup takes any number of project ids", () => {
    expect(mig("9682_financial_periods")).toContain("period matching never consults ERP permissions");
    const rollup = mig("9686_baseline_settings_counters");
    expect(rollup).toContain("pmo_baseline_rollup(p_project_ids uuid[])");
    expect(rollup).toContain("FOREACH pid IN ARRAY p_project_ids");
    expect(rollup).not.toContain("LIMIT 1");
    expect(rollup).toContain("j1_pending");
  });

  it("the settings catalogue carries the five pmo_baseline keys with their defaults", () => {
    const m = mig("9686_baseline_settings_counters");
    for (const key of [
      '"key": "pmo_baseline.require_cut_off"',
      '"key": "pmo_baseline.require_cost_match"',
      '"key": "pmo_baseline.default_hourly_rate"',
      '"key": "pmo_baseline.require_approved_weeks"',
      '"key": "pmo_baseline.include_unbillable"',
    ]) {
      expect(m, key).toContain(key);
    }
    expect(m).toContain('"kind": "int", "min": 0, "max": 100000, "default": 0');
  });

  it("the data reset plan classifies every new table", () => {
    expect(mig("9681_baseline_cost_match_evm")).toContain("pmo_baseline_costs");
    expect(mig("9681_baseline_cost_match_evm")).toContain("data_reset_plan()");
    expect(mig("9682_financial_periods")).toContain("pmo_financial_periods");
    expect(mig("9684_timesheet_actuals")).toContain("pmo_person_rates");
    expect(mig("9685_scenario_identity")).toContain("pmo_scenario_refs");
    for (const t of [
      "pmo_baseline_costs",
      "pmo_baseline_cost_matches",
      "pmo_financial_periods",
      "pmo_person_rates",
      "pmo_scenarios",
      "pmo_scenario_refs",
    ]) {
      expect(dataReset, t).toContain(`| ${t} |`);
    }
  });
});

describe("pmo-baseline API surface", () => {
  it("the module is registered and the controller carries every route", () => {
    expect(pmoArea).toContain("import { PmoBaselineController } from '../pmo-baseline/pmo-baseline.controller';");
    expect(pmoArea).toContain("import { PmoBaselineService } from '../pmo-baseline/pmo-baseline.service';");
    expect(pmoArea).toContain("PmoBaselineController,");
    expect(pmoArea).toContain("PmoBaselineService,");
    expect(appModule).toContain("...PMO_BUNDLE_CONTROLLERS,");
    expect(appModule).toContain("...PMO_BUNDLE_PROVIDERS,");
    expect(ctl).toContain('@Controller("pmo-baseline")');
    for (const [method, route] of ROUTES) {
      const [, tail] = route.split("/pmo-baseline/");
      expect(ctl, `${method} ${route}`).toContain(`"${tail}"`);
    }
    expect(svc).toContain("baseline_create_draft");
    expect(svc).toContain("pmo_baseline_cost_match");
    expect(svc).toContain("pmo_evm_status");
    expect(svc).toContain("pmo_actuals_summary");
    expect(svc).toContain("pmo_baseline_rollup");
    expect(svc).toContain("stepUp.require(auth)");
  });

  it("the response schemas pin the contract samples", () => {
    expect(() =>
      pmoBaselineStatusSchema.parse({
        counters: {
          versions: { total: 2, draft: 1, approved: 1, superseded: 0 },
          sites_with_approved_baseline: 3,
          cost_matches: 1,
          periods: { total: 1, open: 1, closed: 0 },
          scenarios: { total: 1, draft: 1, active: 0, archived: 0 },
          scenario_refs: 2,
          person_rates: 1,
        },
        pmo_baseline_settings: { version: 1, items: [{ key: "pmo_baseline.require_cut_off", value: true }] },
        can_write: true,
      }),
    ).not.toThrow();
    expect(() =>
      evmStatusSchema.parse({
        site_id: "00000000-0000-0000-0000-000000000000",
        status: "unavailable",
        reasons: ["no_approved_baseline"],
        warnings: [],
        baseline_version_id: null,
        cut_off_date: null,
        period_id: null,
        currency: null,
        planned: null,
        earned: null,
        actual: null,
        cpi: null,
        spi: null,
        eac: null,
        vac: null,
        progress_pct: 42.5,
        as_of: "2026-12-11",
        currencies: [],
      }),
    ).not.toThrow();
    expect(() =>
      actualsSummarySchema.parse({
        site_id: "00000000-0000-0000-0000-000000000000",
        completion_pct: 50,
        tasks_total: 2,
        tasks_done: 1,
        hours_total: 2,
        hours_without_rate: 0,
        labour_by_currency: [{ currency: "LYD", hours: 2, cost: 100 }],
        default_rate_hours: 0,
        default_rate_cost: null,
        cost_available: true,
        weeks_approved: 1,
        weeks_submitted_not_approved: 0,
        tasks: [],
        as_of: "2026-12-11",
      }),
    ).not.toThrow();
    expect(() =>
      rollupResponseSchema.parse({
        projects: [
          { project_id: null, versions: 1, sites: 2, sites_with_approved_baseline: 1, evm_valid: 1, evm_unavailable: 1, planned_cost: 100, actual_cost: 40 },
        ],
        j1_pending: true,
        totals: { projects: 1, sites: 2, evm_valid: 1, evm_unavailable: 1 },
      }),
    ).not.toThrow();
    expect(baselineVersionSchema).toBeDefined();
    expect(baselineVersionsResponseSchema).toBeDefined();
    expect(financialPeriodsResponseSchema).toBeDefined();
    expect(scenariosResponseSchema).toBeDefined();
    expect(countersSchema).toBeDefined();
  });

  it("openapi carries the seven version bullets and every path, schema.d.ts mirrors them", () => {
    for (const v of ["0.15.9680", "0.15.9681", "0.15.9682", "0.15.9683", "0.15.9684", "0.15.9685", "0.15.9686"]) {
      expect(openapi, v).toContain(v);
    }
    for (const [, route] of ROUTES) {
      const openapiRoute = route.replace(/:([a-z_]+)/g, "{$1}");
      expect(openapi, openapiRoute).toContain(`  ${openapiRoute}:`);
      expect(schemaDts, openapiRoute).toContain(`    "${openapiRoute}": {`);
    }
    for (const op of [
      "getPmoBaselineStatus",
      "createBaselineDraft",
      "approveBaselineVersion",
      "matchBaselineCosts",
      "getPmoEvmStatus",
      "getPmoActualsSummary",
      "saveFinancialPeriod",
      "createPmoScenario",
      "getPmoBaselineRollup",
    ]) {
      expect(openapi, op).toContain(`operationId: ${op}`);
      expect(schemaDts, op).toContain(`${op}: {`);
    }
    for (const comp of [
      "PmoBaselineStatus",
      "BaselineVersion",
      "EvmStatus",
      "ActualsSummary",
      "FinancialPeriod",
      "PmoScenario",
      "PmoBaselineCounters",
      "PmoBaselineRollup",
    ]) {
      expect(openapi, comp).toContain(`    ${comp}:`);
      expect(schemaDts, comp).toContain(`        ${comp}: {`);
    }
  });

  it("prisma carries the six new models and the baseline version gains cut-off and project", () => {
    for (const model of [
      "PmoBaselineCost",
      "PmoBaselineCostMatch",
      "PmoFinancialPeriod",
      "PmoPersonRate",
      "PmoScenario",
      "PmoScenarioRef",
    ]) {
      expect(prisma, model).toContain(`model ${model} `);
    }
    expect(prisma).toContain("cut_off_date");
    expect(prisma).toContain("project_id");
    expect(prisma).toContain("  costs PmoBaselineCost[]");
    expect(prisma).toContain("  matches PmoBaselineCostMatch[]");
    expect(prisma).toContain("  PmoBaselineCost PmoBaselineCost[]");
    expect(prisma).toContain("  PmoBaselineCostMatch PmoBaselineCostMatch[]");
    expect(prisma).toContain('@@map("pmo_baseline_costs")');
    expect(prisma).toContain('@@map("pmo_financial_periods")');
    expect(prisma).toContain('@@map("pmo_scenarios")');
  });
});

describe("pmo-baseline web surface", () => {
  it("the settings page is wired: import, section, route, where-used, mocks and routes", () => {
    expect(settingsTsx).toContain("import { PmoBaselineSettings } from './PmoBaselineSettings';");
    expect(settingsTabs).toContain("{ key: 'pmo-baseline', adminOnly: true }");
    expect(settingsTsx).toContain('<Route path="pmo-baseline" element={<PmoBaselineSettings />} />');
    expect(whereUsed).toContain("'data/pmo-baseline':");
    for (const [method, route] of ROUTES) {
      expect(realApi, `${method} ${route}`).toContain(`['${method}', '${route}']`);
    }
    expect(handlers).toContain("/pmo-baseline/status");
    expect(handlers).toContain("/pmo-baseline/versions/draft");
    expect(handlers).toContain("/pmo-baseline/rollup");
    expect(handlers).toContain("pmoBaseline");
    for (const hook of [
      "usePmoBaselineStatus",
      "usePmoBaselineVersions",
      "useCreatePmoBaselineDraft",
      "useApprovePmoBaselineVersion",
      "useMatchPmoBaselineCosts",
      "usePmoEvmStatus",
      "usePmoActualsSummary",
      "usePmoFinancialPeriods",
      "usePmoScenarios",
      "usePmoBaselineRollup",
    ]) {
      expect(client, hook).toContain(`export const ${hook} =`);
      expect(page, hook).toContain(hook);
    }
  });

  it("every i18n key the page uses exists in both languages", () => {
    const keys = new Set([...page.matchAll(/t\(["']pmoBaseline\.([A-Za-z0-9_]+)["']/g)].map((m) => m[1]));
    expect(keys.size).toBeGreaterThan(20);
    for (const k of keys) {
      expect(en, `en pmoBaseline.${k}`).toContain(`"${k}"`);
      expect(ar, `ar pmoBaseline.${k}`).toContain(`"${k}"`);
    }
    expect(en).toContain('"section_data_pmo-baseline": "Baseline and measurement"');
    expect(ar).toContain('"section_data_pmo-baseline":');
  });

  it("the spec records the J-1 dependency and makes no PMO load claim", () => {
    expect(spec).toContain("J-1");
    expect(spec).toContain("no fixed limit");
    expect(spec).toContain("no PMO-specific load");
    expect(spec).not.toMatch(/PMO p95|p95 \d+ ms for (the )?PMO/i);
    expect(spec).toContain("unavailable");
    expect(spec).toContain("cut-off");
    expect(handover).toContain("9686");
    expect(relations).toContain("pmo_baseline_costs");
  });
});
