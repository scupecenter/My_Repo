import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AiActionsExecutorService } from "../src/ai/ai-actions-executor.service";
import { unifyAskBundle } from "../src/common/ask-bundle";
import { buildBundle } from "../src/ai/ai-ask-bundle";
const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
describe("items 20/22/25 cleanup carrier", () => {
  it("item 20: Ask bundle one contract, static DI, no dynamic-name loading", () => {
    const svc = read("../src/ai/ai-ask.service.ts");
    expect(svc).not.toContain("await import(");
    expect(svc).not.toContain("ModuleRef");
    expect(svc).toContain('import { AskService } from "../ask/ask.service"');
    const bundle = read("../src/ai/ai-ask-bundle.ts");
    expect(bundle).toContain("can_execute: false");
    expect(bundle).toContain("citations: AskCitation[]");
  });
  it("item 22: ProposalExecutor is the sole executor service", () => {
    expect(AiActionsExecutorService.name).toBe("AiActionsExecutorService");
    const doc = read("../../../docs/spec/ai-deterministic-rules-and-queues.md");
    for (const s of ["ai-design48", "ai-governance52", "ai-qal22", "ProposalExecutor",
      "automation_event_outbox", "integration_outbox", "durable_jobs", "deterministic"])
      expect(doc).toContain(s);
    // All three surfaces carry the item-22 header, ai-design48 included.
    const surfaces = ["../src/ai-design48/surface.service.ts",
      "../src/ai-governance52/governance52.service.ts", "../src/ai-qal22/qal22.service.ts"];
    for (const f of surfaces) {
      const src = read(f);
      expect(src, f).toContain("deterministic rule surface");
      expect(src, f).toContain("ProposalExecutor (AiActionsExecutorService)");
      expect(src, f).toContain("can_execute stays false");
      // Negative: no executor and no model import on any rule surface
      // (the header names ProposalExecutor; imports must never pull it in).
      const imports = src.split("\n").filter((l) => l.startsWith("import ")).join("\n");
      expect(imports, f).not.toMatch(/ai-actions-executor|ProposalExecutor|AiActionsExecutorService/);
      expect(imports, f).not.toMatch(/ai\.service|ai\.client|AiService|runFeature|loadAiInterface/);
    }
  });
  it("item 22: Ask convert stores a proposal only, never a second executor", () => {
    const svc = read("../src/ai/ai-ask.service.ts");
    expect(svc).toContain("ai_ask_proposal_add");
    expect(svc).toContain('execution_status: "proposed"');
    const imports = svc.split("\n").filter((l) => l.startsWith("import ")).join("\n");
    expect(imports).not.toMatch(/ai-actions-executor|ProposalExecutor|AiActionsExecutorService/);
    const doc = read("../../../docs/spec/ai-deterministic-rules-and-queues.md");
    for (const t of ["POST /ai/ask/convert", "ai_ask_proposal_add", "can_execute: false",
      "not a second write path beside `ProposalExecutor`"])
      expect(doc).toContain(t);
  });
  it("item 20: direct DI in all 3 places, no ModuleRef/dynamic/silent null", () => {
    for (const f of ["../src/ask/ask.service.ts", "../src/ask/ai-interface.ts",
      "../src/ai/ai-ask.service.ts", "../src/connect-ask/connect-ask.service.ts"]) {
      const s = read(f);
      expect(s, f).not.toContain("from '@nestjs/core'");
      expect(s, f).not.toContain('from "@nestjs/core"');
      expect(s, f).not.toMatch(/await import\(spec\)|import\(aiSpec\)/);
    }
    expect(read("../src/connect-ask/connect-ask-bridge.ts")).toContain("bridge_failed:");
    const common = read("../src/common/ask-bundle.ts");
    expect(common).toContain("can_execute: false");
    expect(common).toContain("unifyAskBundle");
    expect(read("../src/ask/ask.service.ts")).toContain("unifyAskBundle");
  });
  it("item 20: unified bundle keeps citations/clarification and hard can_execute=false", () => {
    const b = unifyAskBundle({
      answer: "a", citations: [{ href: "/x", label: "X" }],
      clarification: { needed: true }, query_plan: { intent: "count" },
      execution_status: "needs_clarification",
      ...({ can_execute: true } as object),
    } as never);
    expect(b.can_execute).toBe(false);
    expect(b.citations).toEqual([{ href: "/x", label: "X" }]);
    expect(b.clarification).toEqual({ needed: true });
    expect(b.plan).toEqual({ intent: "count" });
    expect(b.query_plan).toEqual({ intent: "count" });
    expect(b.version).toBe(1);
    const svc = read("../src/ask/ask.service.ts");
    expect(svc).toContain("{ clarification }");
    expect(svc).toContain("{ citations: a.citations }");
    expect(svc).toContain("{ citations: citationsOf(sources) }");
  });
  it("item 20 negative: no dead absence branches, wrappers or optional can_execute", () => {
    const aiAsk = read("../src/ai/ai-ask.service.ts");
    expect(aiAsk).not.toContain("askModule(");
    expect(aiAsk).not.toContain("available()");
    expect(aiAsk).not.toContain("if (!engine)");
    expect(aiAsk).not.toContain("ask_module_not_merged");
    const ask = read("../src/ask/ask.service.ts");
    expect(ask).not.toContain("if (!ai)");
    const web = read("../../web/src/api/ask.ts");
    expect(web).toContain("can_execute: false;");
    expect(web).not.toContain("can_execute?:");
    // buildBundle itself routes through the one unifyAskBundle contract.
    const bundle = read("../src/ai/ai-ask-bundle.ts");
    expect(bundle.indexOf("unifyAskBundle({")).toBeGreaterThan(bundle.indexOf("export function buildBundle"));
  });
  it("item 20 negative: fallback sources stay cited with visible state, can_execute hard false", () => {
    const sources = [{ entity: "site", id: "/sites/1", display: "Site 1", href: "/sites/1" }];
    const b = buildBundle({
      requestId: null, answer: "a", records: [], sources,
      state: { sources, engine: "count" }, limit: 0, semantic: false,
      clarification: null, proposalsEnabled: false, hasSession: false,
    });
    expect(b.can_execute).toBe(false);
    expect(b.execution_status).toBe("answered");
    expect(b.citations.map((c) => c.citation_id)).toEqual(["site:/sites/1"]);
    expect(b.state).toEqual({ sources, engine: "count" });
    expect(b.qc_warnings.map((w) => w.code)).not.toContain("no_evidence");
    const svc = read("../src/ai/ai-ask.service.ts");
    expect(svc).toContain("records: [], sources, context: b.context");
    expect(svc).not.toContain("state: {}, limit: 0");
  });
  it("item 25: slack one-outbox final schema, mirror identical", () => {
    const mig = read("../prisma/migrations/202701021217_cleanup_ask_proposal_slack/migration.sql");
    expect(read("../../../db/sql/202701021217_cleanup_ask_proposal_slack.sql")).toBe(mig);
    // Package 5: the parallel slack_messages queue is abolished; every
    // Slack row lives on the one automation_event_outbox under FORCE RLS.
    expect(mig).toContain("DROP TABLE IF EXISTS public.slack_messages");
    expect(mig).toContain("automation_event_outbox");
    expect(mig).toContain("FORCE ROW LEVEL SECURITY");
    expect(mig).not.toContain("INSERT INTO public.slack_messages");
    expect(mig).not.toContain("slack_messages_queue_idx");
    expect(mig).not.toContain("slack_messages_status_idx");
  });
});
