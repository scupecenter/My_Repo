import { Injectable, Optional } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException, problems } from "../common/problem";
import { DbCallService } from "../db/db-call.service";
import { EntityRelatedService } from "../relations/entity-related.service";
import { AI81_ENTITY_KIND, AI_CAPABILITY_POSTURE, evalVerdict81, normalizeRegistry81,
  rollbackTarget, validateRegistry81, verifyAnswerCitations,
  type Ai81EvalSummary, type Ai81ReadRecord, type Ai81Settings, type Ai81Verdict } from "./ai-registry81.rules";
import type { AiPromptVersion } from "./ai-governance";

/**
 * Item 81 service (decision 551): the thin I/O shell over ai-registry81.rules.
 * Inert while `ai.registry_citations_eval` is OFF (shipped default): every
 * method answers without touching the database beyond the settings read, and
 * the ask/write/eval doors behave exactly as before. While ON:
 *  - answers are citation-verified against the records the server read, cited
 *    records + review flags persist linked to the run and its audit row, and
 *    origin links are confirmed through EntityRelatedService as the caller;
 *  - proposed actions enter HITL and never auto-execute (can_execute=false);
 *  - eval runs are compared with the previous run of the same set and a
 *    regression emits ai.eval_regressed with a rollback recommendation.
 */
@Injectable()
export class AiRegistry81Service {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    @Optional() private readonly related?: EntityRelatedService,
  ) {}

  private doorKnown: boolean | null = null;

  async settings(): Promise<Ai81Settings> {
    // Before migration 999692 lands the door does not exist: probe once
    // (a failed call would poison the request transaction), stay OFF.
    if (this.doorKnown === null) {
      const probe = await this.db.rows<{ ok: boolean }>(
        Prisma.sql`SELECT to_regprocedure('public.ai81_settings()') IS NOT NULL AS ok`);
      this.doorKnown = probe[0]?.ok === true;
    }
    if (!this.doorKnown) return normalizeRegistry81(undefined);
    const rows = await this.db.rows<{ r: unknown }>(Prisma.sql`SELECT ai81_settings() AS r`);
    return normalizeRegistry81(rows[0]?.r);
  }

  /** GET /settings/ai/registry81: posture (decision 551) + live settings. */
  async state() {
    await this.access.requireAdmin("ai", "view");
    const settings = await this.settings();
    return { posture: AI_CAPABILITY_POSTURE, settings, validation: validateRegistry81(settings) };
  }

  /**
   * Verify one answer's citations and persist the linkage. Returns the
   * verdict; the caller rejects (422) when action is 'reject'. Origin links
   * of verified citations are confirmed through EntityRelatedService as the
   * caller — a citation whose origin the caller may not open is unverified.
   */
  async verifyAnswer(auth: AuthContext | null, callId: string | null, answer: string,
                     read: Ai81ReadRecord[]): Promise<Ai81Verdict | null> {
    const settings = await this.settings();
    if (!settings.enabled || !callId) return null;
    const verdict = verifyAnswerCitations(settings, answer, read);
    if (this.related) {
      for (const c of verdict.citations) {
        if (!c.verified || !c.kind || !AI81_ENTITY_KIND[c.kind]) continue;
        try {
          await this.related.related(auth as AuthContext, AI81_ENTITY_KIND[c.kind]!, c.record_id);
        } catch {
          c.verified = false;
          c.origin_href = null;
          if (!verdict.reasons.includes("origin_not_readable")) verdict.reasons.push("origin_not_readable");
          verdict.ok = false;
          if (verdict.action === "deliver")
            verdict.action = settings.citation_mode === "reject" ? "reject" : "deliver_flagged";
        }
      }
    }
    await this.db.rows(Prisma.sql`SELECT ai81_answer_record(${callId}::uuid,
      ${JSON.stringify(verdict.citations)}::jsonb, ${JSON.stringify(verdict.reasons)}::jsonb,
      ${verdict.action}::text) AS r`);
    return verdict;
  }

  /** Throws the 422 an uncited/fabricated answer earns in reject mode. */
  assertDeliverable(verdict: Ai81Verdict | null): void {
    if (verdict?.action === "reject")
      throw new ProblemException(422, "validation_failed", {
        detail: `Answer blocked by citation enforcement (${verdict.reasons.join(", ")}): every fact must cite a record the server read as [record:<id>].`,
      });
  }

  /** A proposed action enters HITL; returns true while the layer is on, in
   *  which case the caller must never auto-execute it (decision 551). */
  async hitlPropose(input: { proposal_ref: string; action_kind: string; scope?: string;
                             sensitive: boolean; reasons: string[]; call_id?: string | null }): Promise<boolean> {
    const settings = await this.settings();
    if (!settings.enabled) return false;
    await this.db.rows(Prisma.sql`SELECT ai81_hitl_propose(${JSON.stringify(input)}::jsonb) AS r`);
    return true;
  }

  async hitlDecide(proposalRef: string, approved: boolean, reason: string): Promise<void> {
    const settings = await this.settings();
    if (!settings.enabled) return;
    await this.db.rows(Prisma.sql`SELECT ai81_hitl_decide(${proposalRef}::text,
      ${approved}::boolean, ${reason}::text) AS r`);
  }

  /**
   * After an eval run is recorded: thresholds + regression vs the previous
   * run of the same set. A regression persists the audit row and emits
   * ai.eval_regressed; the rollback target is the newest approved prompt
   * version (applying it stays an admin config save — HITL).
   */
  async evalAfterRun(input: { run_id: string; set_id: string | null; summary: Ai81EvalSummary;
                              prompt_versions: AiPromptVersion[] }) {
    const settings = await this.settings();
    if (!settings.enabled) return null;
    const prevRows = await this.db.rows<{ r: { pass_rate: number } | null }>(
      Prisma.sql`SELECT ai81_eval_previous(${input.set_id}::text, ${input.run_id}::uuid) AS r`);
    const previous = prevRows[0]?.r ?? null;
    const verdict = evalVerdict81(settings, input.summary,
      previous ? { pass_rate: Number(previous.pass_rate) } : null);
    const target = verdict.rollback_recommended ? rollbackTarget(input.prompt_versions) : null;
    if (verdict.regressed) {
      await this.db.rows(Prisma.sql`SELECT ai81_eval_regressed(${input.run_id}::uuid,
        ${JSON.stringify({ ...verdict, set_id: input.set_id,
                           rollback_prompt_version: target?.version ?? null })}::jsonb) AS r`);
    }
    return { ...verdict, rollback_prompt_version: target?.version ?? null };
  }

  /** GET /settings/ai/runs/:id/links — run <-> cited <-> HITL <-> audit. */
  async runLinks(callId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(callId)) throw problems.notFound();
    const rows = await this.db.rows<{ r: unknown }>(
      Prisma.sql`SELECT ai81_run_links(${callId}::uuid) AS r`);
    return rows[0]!.r;
  }

  async reviewFlags() {
    await this.access.requireAdmin("ai", "edit");
    const rows = await this.db.rows<{ r: unknown[] }>(Prisma.sql`SELECT ai81_review_flags() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async reviewResolve(id: string, resolution: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireAdmin("ai", "edit");
    const rows = await this.db.rows<{ r: unknown }>(
      Prisma.sql`SELECT ai81_review_resolve(${id}::uuid, ${resolution}::text) AS r`);
    return rows[0]!.r;
  }
}
import { Injectable, Optional } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException, problems } from "../common/problem";
import { DbCallService } from "../db/db-call.service";
import { EntityRelatedService } from "../relations/entity-related.service";
import { AI81_ENTITY_KIND, AI_CAPABILITY_POSTURE, evalVerdict81, normalizeRegistry81,
  rollbackTarget, validateRegistry81, verifyAnswerCitations,
  type Ai81EvalSummary, type Ai81ReadRecord, type Ai81Settings, type Ai81Verdict } from "./ai-registry81.rules";
import type { AiPromptVersion } from "./ai-governance";

/**
 * Item 81 service (decision 551): the thin I/O shell over ai-registry81.rules.
 * Inert while `ai.registry_citations_eval` is OFF (shipped default): every
 * method answers without touching the database beyond the settings read, and
 * the ask/write/eval doors behave exactly as before. While ON:
 *  - answers are citation-verified against the records the server read, cited
 *    records + review flags persist linked to the run and its audit row, and
 *    origin links are confirmed through EntityRelatedService as the caller;
 *  - proposed actions enter HITL and never auto-execute (can_execute=false);
 *  - eval runs are compared with the previous run of the same set and a
 *    regression emits ai.eval_regressed with a rollback recommendation.
 */
@Injectable()
export class AiRegistry81Service {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    @Optional() private readonly related?: EntityRelatedService,
  ) {}

  private doorKnown: boolean | null = null;

  async settings(): Promise<Ai81Settings> {
    // Before migration 999693 lands the door does not exist: probe once
    // (a failed call would poison the request transaction), stay OFF.
    if (this.doorKnown === null) {
      const probe = await this.db.rows<{ ok: boolean }>(
        Prisma.sql`SELECT to_regprocedure('public.ai81_settings()') IS NOT NULL AS ok`);
      this.doorKnown = probe[0]?.ok === true;
    }
    if (!this.doorKnown) return normalizeRegistry81(undefined);
    const rows = await this.db.rows<{ r: unknown }>(Prisma.sql`SELECT ai81_settings() AS r`);
    return normalizeRegistry81(rows[0]?.r);
  }

  /** GET /settings/ai/registry81: posture (decision 551) + live settings. */
  async state() {
    await this.access.requireAdmin("ai", "view");
    const settings = await this.settings();
    return { posture: AI_CAPABILITY_POSTURE, settings, validation: validateRegistry81(settings) };
  }

  /**
   * Verify one answer's citations and persist the linkage. Returns the
   * verdict; the caller rejects (422) when action is 'reject'. Origin links
   * of verified citations are confirmed through EntityRelatedService as the
   * caller — a citation whose origin the caller may not open is unverified.
   */
  async verifyAnswer(auth: AuthContext | null, callId: string | null, answer: string,
                     read: Ai81ReadRecord[]): Promise<Ai81Verdict | null> {
    const settings = await this.settings();
    if (!settings.enabled || !callId) return null;
    const verdict = verifyAnswerCitations(settings, answer, read);
    if (this.related) {
      for (const c of verdict.citations) {
        if (!c.verified || !c.kind || !AI81_ENTITY_KIND[c.kind]) continue;
        try {
          await this.related.related(auth as AuthContext, AI81_ENTITY_KIND[c.kind]!, c.record_id);
        } catch {
          c.verified = false;
          c.origin_href = null;
          if (!verdict.reasons.includes("origin_not_readable")) verdict.reasons.push("origin_not_readable");
          verdict.ok = false;
          if (verdict.action === "deliver")
            verdict.action = settings.citation_mode === "reject" ? "reject" : "deliver_flagged";
        }
      }
    }
    await this.db.rows(Prisma.sql`SELECT ai81_answer_record(${callId}::uuid,
      ${JSON.stringify(verdict.citations)}::jsonb, ${JSON.stringify(verdict.reasons)}::jsonb,
      ${verdict.action}::text) AS r`);
    return verdict;
  }

  /** Throws the 422 an uncited/fabricated answer earns in reject mode. */
  assertDeliverable(verdict: Ai81Verdict | null): void {
    if (verdict?.action === "reject")
      throw new ProblemException(422, "validation_failed", {
        detail: `Answer blocked by citation enforcement (${verdict.reasons.join(", ")}): every fact must cite a record the server read as [record:<id>].`,
      });
  }

  /** A proposed action enters HITL; returns true while the layer is on, in
   *  which case the caller must never auto-execute it (decision 551). */
  async hitlPropose(input: { proposal_ref: string; action_kind: string; scope?: string;
                             sensitive: boolean; reasons: string[]; call_id?: string | null }): Promise<boolean> {
    const settings = await this.settings();
    if (!settings.enabled) return false;
    await this.db.rows(Prisma.sql`SELECT ai81_hitl_propose(${JSON.stringify(input)}::jsonb) AS r`);
    return true;
  }

  async hitlDecide(proposalRef: string, approved: boolean, reason: string): Promise<void> {
    const settings = await this.settings();
    if (!settings.enabled) return;
    await this.db.rows(Prisma.sql`SELECT ai81_hitl_decide(${proposalRef}::text,
      ${approved}::boolean, ${reason}::text) AS r`);
  }

  /**
   * After an eval run is recorded: thresholds + regression vs the previous
   * run of the same set. A regression persists the audit row and emits
   * ai.eval_regressed; the rollback target is the newest approved prompt
   * version (applying it stays an admin config save — HITL).
   */
  async evalAfterRun(input: { run_id: string; set_id: string | null; summary: Ai81EvalSummary;
                              prompt_versions: AiPromptVersion[] }) {
    const settings = await this.settings();
    if (!settings.enabled) return null;
    const prevRows = await this.db.rows<{ r: { pass_rate: number } | null }>(
      Prisma.sql`SELECT ai81_eval_previous(${input.set_id}::text, ${input.run_id}::uuid) AS r`);
    const previous = prevRows[0]?.r ?? null;
    const verdict = evalVerdict81(settings, input.summary,
      previous ? { pass_rate: Number(previous.pass_rate) } : null);
    const target = verdict.rollback_recommended ? rollbackTarget(input.prompt_versions) : null;
    if (verdict.regressed) {
      await this.db.rows(Prisma.sql`SELECT ai81_eval_regressed(${input.run_id}::uuid,
        ${JSON.stringify({ ...verdict, set_id: input.set_id,
                           rollback_prompt_version: target?.version ?? null })}::jsonb) AS r`);
    }
    return { ...verdict, rollback_prompt_version: target?.version ?? null };
  }

  /** GET /settings/ai/runs/:id/links — run <-> cited <-> HITL <-> audit. */
  async runLinks(callId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(callId)) throw problems.notFound();
    const rows = await this.db.rows<{ r: unknown }>(
      Prisma.sql`SELECT ai81_run_links(${callId}::uuid) AS r`);
    return rows[0]!.r;
  }

  async reviewFlags() {
    await this.access.requireAdmin("ai", "edit");
    const rows = await this.db.rows<{ r: unknown[] }>(Prisma.sql`SELECT ai81_review_flags() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async reviewResolve(id: string, resolution: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    await this.access.requireAdmin("ai", "edit");
    const rows = await this.db.rows<{ r: unknown }>(
      Prisma.sql`SELECT ai81_review_resolve(${id}::uuid, ${resolution}::text) AS r`);
    return rows[0]!.r;
  }
}
