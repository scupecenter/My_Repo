import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildTeamsAdaptiveCard, chatDestinationPayload, isRetiredTeamsConnectorHost,
  isTeamsWorkflowsHost, teamsCardFormatInfo, teamsWebhookWarning,
} from "../src/integrations/teams-adaptive-card";

describe("CON-07 Teams Adaptive Card (Workflows webhook)", () => {
  it("builds the Workflows message envelope with an Open button, never a MessageCard", () => {
    const p = buildTeamsAdaptiveCard({
      title: "Task overdue", text: "Site A inspection", subtitle: "task_overdue · task 42",
      openUrl: "https://pmis.example/tasks/42",
    }) as { type: string; attachments: { contentType: string; content: { type: string; version: string; body: { text: string }[]; actions: { type: string; title: string; url: string }[] } }[] };
    expect(p.type).toBe("message");
    expect(JSON.stringify(p)).not.toContain("MessageCard");
    const att = p.attachments[0]!;
    expect(att.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(att.content.type).toBe("AdaptiveCard");
    expect(att.content.body.map((b) => b.text)).toContain("Task overdue");
    expect(att.content.actions).toEqual([
      { type: "Action.OpenUrl", title: "Open", url: "https://pmis.example/tasks/42" },
    ]);
  });

  it("refuses a non-https Open link and omits the button without one", () => {
    const bad = buildTeamsAdaptiveCard({ title: "T", text: "", openUrl: "javascript:alert(1)" }) as
      { attachments: { content: { actions?: unknown[] } }[] };
    expect(bad.attachments[0]!.content.actions).toBeUndefined();
    const none = buildTeamsAdaptiveCard({ title: "T", text: "x" }) as
      { attachments: { content: { actions?: unknown[] } }[] };
    expect(none.attachments[0]!.content.actions).toBeUndefined();
  });

  it("warns on the retired *.webhook.office.com host only", () => {
    expect(isRetiredTeamsConnectorHost("outlook.webhook.office.com")).toBe(true);
    expect(isTeamsWorkflowsHost("prod-1.logic.azure.com")).toBe(true);
    expect(teamsWebhookWarning("https://outlook.webhook.office.com/webhook/abc")).toContain("Workflows");
    expect(teamsWebhookWarning("https://prod-1.logic.azure.com/workflows/abc")).toBeNull();
    expect(teamsWebhookWarning("")).toBeNull();
  });

  it("chat destinations: Slack stays text, Teams hosts get the Adaptive Card", () => {
    expect(chatDestinationPayload("https://hooks.slack.com/services/x", "Hi")).toEqual({ text: "Hi" });
    const teams = chatDestinationPayload("https://prod-1.logic.azure.com/workflows/x", "Hi", "https://pmis.example/a");
    expect(JSON.stringify(teams)).toContain("AdaptiveCard");
    expect(JSON.stringify(teams)).not.toContain("MessageCard");
    const legacy = chatDestinationPayload("https://outlook.webhook.office.com/webhook/x", "Hi");
    expect(JSON.stringify(legacy)).toContain("AdaptiveCard");
  });

  it("format info: legacy MessageCard off, Workflows help present", () => {
    const info = teamsCardFormatInfo();
    expect(info.format).toBe("adaptive_card");
    expect(info.legacy_message_card_enabled).toBe(false);
    expect(String(info.help)).toContain("Workflows");
  });

  it("migration: OFF seed, definer door, mirror identical; callers wired", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/202612311810_con07_teams_adaptive_card/migration.sql", import.meta.url), "utf8");
    const mirror = readFileSync(new URL(
      "../../../db/sql/202612311810_con07_teams_adaptive_card.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain('"legacy_message_card_enabled":false');
    expect(sql).toContain("teams_card_format_json");
    expect(sql).toContain("SECURITY DEFINER");
    const svc = readFileSync(new URL(
      "../src/integrations/external-integrations.service.ts", import.meta.url), "utf8");
    expect(svc).toContain("buildTeamsAdaptiveCard");
    expect(svc).not.toContain("'MessageCard'");
    const outbound = readFileSync(new URL(
      "../src/integrations/outbound.service.ts", import.meta.url), "utf8");
    expect(outbound).toContain("chatDestinationPayload");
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
describe('CON-07 execution proof as sham_app', () => {
  it('teams card format door executes as sham_app; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const fmt = await asApp(async () => (await execDb.query(
        `SELECT public.teams_card_format_json() AS j`)).rows[0].j);
      expect(fmt.format).toBe('adaptive_card');
      expect(fmt.legacy_message_card_enabled).toBe(false);
      expect(fmt.warn_retired_host).toBe(true);
      expect(fmt.retired_host_suffix).toBe('.webhook.office.com');
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(`SELECT public.teams_card_format_json()`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
