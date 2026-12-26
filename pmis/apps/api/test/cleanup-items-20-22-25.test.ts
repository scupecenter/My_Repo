import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ProposalExecutor, AiActionsExecutorService } from "../src/ai/ai-actions-executor.service";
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
  });
  it("item 25: slack_messages final-schema guard, mirror identical", () => {
    const mig = read("../prisma/migrations/999988_cleanup_ask_proposal_slack/migration.sql");
    expect(read("../../../db/sql/999988_cleanup_ask_proposal_slack.sql")).toBe(mig);
    expect(mig).toContain("final-schema drift");
    expect(mig).not.toMatch(/DROP TABLE|DROP COLUMN/);
  });
});
