import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  isTeamsForbidden, teamsDelegatedAuthorizeUrl, teamsDelegatedTokenBody,
  teamsDeliveryPlan, teamsOutgoingReply, teamsWebhookHmacOk,
} from "../src/integrations/teams-channel";

const cfg = { team_id: "t1", channel_id: "c1" };
const hook = { webhook_url: "https://outlook.office.com/webhook/x" };

describe("CON-06 Teams channel delivery", () => {
  it("webhook preferred when present; delegated when chosen/only", () => {
    expect(teamsDeliveryPlan(cfg, hook, true)).toBe("webhook");
    expect(teamsDeliveryPlan({ ...cfg, channel_delivery: "delegated" }, hook, true)).toBe("delegated");
    expect(teamsDeliveryPlan(cfg, {}, true)).toBe("delegated");
    expect(teamsDeliveryPlan(cfg, hook, false)).toBe("webhook");
    expect(teamsDeliveryPlan(cfg, {}, false)).toBe("none");
    expect(teamsDeliveryPlan({ channel_delivery: "webhook" }, {}, true)).toBe("none");
  });

  it("403 detection drives the one webhook fallback", () => {
    expect(isTeamsForbidden("graph answered 403 (Authorization_RequestDenied)")).toBe(true);
    expect(isTeamsForbidden("graph answered 500")).toBe(false);
    expect(isTeamsForbidden(null)).toBe(false);
  });

  it("outgoing webhook HMAC decodes the base64 security token first", () => {
    const key = Buffer.from("0123456789abcdef0123456789abcdef");
    const token = key.toString("base64");
    const body = Buffer.from(JSON.stringify({ text: "hi" }));
    const good = createHmac("sha256", key).update(body).digest("base64");
    expect(teamsWebhookHmacOk(token, body, `HMAC ${good}`)).toBe(true);
    const wrongKey = createHmac("sha256", token).update(body).digest("base64");
    expect(teamsWebhookHmacOk(token, body, `HMAC ${wrongKey}`)).toBe(false);
    expect(teamsOutgoingReply("Received.")).toEqual({ type: "message", text: "Received." });
  });

  it("delegated consent asks ChannelMessage.Send delegated + offline_access", () => {
    const url = teamsDelegatedAuthorizeUrl(
      "https://login.microsoftonline.com", "tenant", "client",
      "https://pmis.example/api/v1/settings/integrations/external/teams/delegated/callback", "st");
    expect(decodeURIComponent(url)).toContain("scope=offline_access ChannelMessage.Send");
    expect(url).toContain("response_type=code");
    const body = new URLSearchParams(teamsDelegatedTokenBody("client", "secret", { refreshToken: "rt" }));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("scope")).toBe("offline_access ChannelMessage.Send");
  });

  it("migration: sealed refresh, RLS, mirror identical; no app-only post", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/202612311706_con06_teams_delegated/migration.sql", import.meta.url), "utf8");
    const mirror = readFileSync(new URL(
      "../../../db/sql/202612311706_con06_teams_delegated.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain("teams_delegated_account");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    const svc = readFileSync(new URL(
      "../src/integrations/external-integrations.service.ts", import.meta.url), "utf8");
    expect(svc).toContain("teamsDeliver");
    expect(svc).toContain("test_message");
    expect(svc).not.toContain("graphChannel");
  });
});
