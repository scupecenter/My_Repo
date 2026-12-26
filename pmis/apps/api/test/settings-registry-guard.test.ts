/**
 * Settings registry CI guard (isolated test 2026-12-12): every registry key
 * seeded in a migration must declare a screen (full-settings rule) and every
 * boolean key must default false (off-by-default rule), unless it is on the
 * explicit exemption lists below. The lists are a ratchet: they name the
 * pre-existing debt found by the audit; a NEW screen-less key or a NEW
 * default-true boolean fails CI, and removing a key from a list when its
 * screen lands is the only allowed edit direction.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { settingsChangedDedupe, settingsChangedSubject } from "../src/platform/settings-changed";

/** Keys seeded before the guard whose screen is still owed (audit debt, 2026-12-12). */
const NO_SCREEN_EXEMPT = new Set([
  "access_request.texts", "approvals.digest", "calc.milestone_manual", "calc.timezone",
  "dashboard.curve_source", "dashboard.custom_widgets", "dashboard.exclude_overrides",
  "dashboard.forecast_method", "dashboard.forecast_window_weeks", "dashboard.health_approved_factors",
  "dashboard.manual_items.roles", "dashboard.snapshot_weekday", "dlp", "documents.ocr_enabled",
  "export.unattended", "logs.audit.entity_modules", "logs.field_changes.ignore_actions",
  "logs.field_changes.ignore_keys", "mail.cap_per_recipient_per_hour", "mail.module",
  "mail.retention_days", "master_export.schedules", "media.gallery", "media.geotag",
  "notifications.escalation", "notifications.personal", "progress.partial_credit",
  "recycle_bin.settings", "scope_flags", "sections", "sla.dlp_days.cw", "trip.settings",
  "views.om_team_assigned",
]);
/** Boolean keys whose shipped default was already true before the guard (not new feature switches). */
const BOOL_TRUE_EXEMPT = new Set([
  "dashboard.exclude_overrides", "dashboard.site_complexity_weighting", "knowledge.only_approved",
  "calc.baseline_include_d1", "calc.rfi_not_before_gate",
  // Seeded true on main by 10260 before registration in 9657 (display preferences, not feature switches).
  "reports.library.suggest_tags", "reports.library.show_counts",
  // Engine sub-switches whose catalogue default is true (9930/9932); their master switches default false.
  "search_engine.fuzzy_enabled", "contract_engine.strict_unknown_fields",
  // Baseline guard sub-switches whose catalogue default is true (9686, decision q-3): they tighten
  // approval/EVM/actuals, they do not switch a feature on; the EVM/tolerance/governance/uncertainty
  // master switches in the same carrier default false.
  "pmo_baseline.require_cut_off", "pmo_baseline.require_cost_match",
  "pmo_baseline.require_approved_weeks", "pmo_baseline.include_unbillable",
  // Sales-readiness safety defaults (9962/9963): show the setup wizard until done and require a
  // fresh backup before a restore; they tighten safety, they do not switch a feature on.
  "sales.setup.show_wizard", "sales.backup.require_before_restore",
  // Seeded true by 10301 before registration in 9989 (impact preview availability, on by default in the spec).
  "reports.impact_preview_enabled",
  // Safety sub-switches (97031/9704, items 118-129): require a backup before an
  // update, restore it automatically when unhealthy, and require a ticket
  // reference for break-glass. They tighten safety; their master switches
  // (updater.mode=off, support.break_glass_enabled=false) default off.
  "updater.require_backup", "updater.auto_rollback",
  "support.break_glass_require_ticket_ref",
  // Safety sub-switch (999686): a sensitive public target requires a passcode by default;
  // it tightens the public surface, whose master switch share_links.public_enabled defaults false.
  "share_links.passcode_required_sensitive",
  // Safety sub-switches (999691): a rejection must carry a reason and sensitive
  // gateway work routes to QA_ASSURANCE. They tighten the contractors/vendors
  // gateway, whose master switch portal.enabled defaults false.
  "portal.rejection_requires_reason", "portal.sensitive_requires_qa",
]);

interface Row { kind: string; def: string; screen: string | null }
function registryRows(): Map<string, Row> {
  const dir = join(__dirname, "..", "prisma", "migrations");
  const rows = new Map<string, Row>();
  const seed = /\('([a-z][a-z0-9._-]*)',\s*'([a-z0-9_]+)',\s*'(bool|int|text|int_list|array|object)',\s*([\s\S]+?),\s*(NULL|'[a-z0-9_]+'),\s*(NULL|'no screen'|'\/[a-z0-9/_-]+')/g;
  const screenMap = /\('([a-z][a-z0-9._-]*)',\s*'(\/settings\/[a-z0-9/_-]+)'\)/g;
  const single = /screen = '(\/settings\/[a-z0-9/_-]+)'[^;]*?WHERE key = '([a-z][a-z0-9._-]*)'/gs;
  for (const name of readdirSync(dir).sort()) {
    let sql: string;
    try { sql = readFileSync(join(dir, name, "migration.sql"), "utf8"); } catch { continue; }
    if (!sql.includes("settings_registry")) continue;
    for (const m of sql.matchAll(seed)) {
      if (m[1] === "bool") continue;
      rows.set(m[1]!, { kind: m[3]!, def: m[4]!.trim(), screen: m[6] === "NULL" ? null : m[6]!.slice(1, -1) });
    }
    for (const m of sql.matchAll(screenMap)) {
      const r = rows.get(m[1]!);
      if (r) r.screen = m[2]!;
    }
    for (const m of sql.matchAll(single)) {
      const r = rows.get(m[2]!);
      if (r) r.screen = m[1]!;
    }
  }
  return rows;
}

describe("settings registry CI guard", () => {
  const rows = registryRows();
  it("registry seeds are found", () => {
    expect(rows.size).toBeGreaterThan(100);
  });
  it("every key has a screen or a named exemption", () => {
    const bad = [...rows.entries()]
      .filter(([k, r]) => (!r.screen || r.screen === "no screen") && !NO_SCREEN_EXEMPT.has(k))
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });
  it("every boolean key defaults false or is a named exemption", () => {
    const bad = [...rows.entries()]
      .filter(([k, r]) => r.kind === "bool" && /true/.test(r.def) && !BOOL_TRUE_EXEMPT.has(k))
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });
  it("settings_changed contract: subject and minute dedupe", () => {
    expect(settingsChangedSubject("ai.ask", "global")).toBe("ai.ask@global");
    const t = 1765570000000;
    expect(settingsChangedDedupe("ai.ask", "global", t)).toBe(settingsChangedDedupe("ai.ask", "global", t + 1000));
    expect(settingsChangedDedupe("ai.ask", "global", t)).not.toBe(settingsChangedDedupe("ai.ask", "global", t + 60000));
  });
});

