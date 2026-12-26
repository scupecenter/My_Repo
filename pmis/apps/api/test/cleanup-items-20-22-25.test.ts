import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ProposalExecutor, AiActionsExecutorService } from "../src/ai/ai-actions-executor.service";
import { unifyAskBundle } from "../src/common/ask-bundle";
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
    expect(ProposalExecutor).toBe(AiActionsExecutorService);
    const doc = read("../../../docs/spec/ai-deterministic-rules-and-queues.md");
    for (const s of ["ai-design48", "ai-governance52", "ai-qal22", "ProposalExecutor",
      "automation_event_outbox", "integration_outbox", "durable_jobs", "deterministic"])
      expect(doc).toContain(s);
    for (const f of ["../src/ai-governance52/governance52.service.ts", "../src/ai-qal22/qal22.service.ts"])
      expect(read(f)).toContain("deterministic rule surface");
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
  it("item 25: slack_messages final-schema guard, mirror identical", () => {
    const mig = read("../prisma/migrations/999988_cleanup_ask_proposal_slack/migration.sql");
    expect(read("../../../db/sql/999988_cleanup_ask_proposal_slack.sql")).toBe(mig);
    expect(mig).toContain("final-schema drift");
    expect(mig).not.toMatch(/DROP TABLE|DROP COLUMN/);
    expect(mig).toContain("slack_messages_queue_idx");
    expect(mig).not.toContain("slack_messages_status_idx");
  });
});
