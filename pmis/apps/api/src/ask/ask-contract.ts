import { ProblemException, problems } from '../common/problem';

/**
 * The ONE Ask contract (TEST2-36): three doors, one set of rules.
 *
 * POST /ask (the Ask panel), POST /ai/ask (the AI surface) and
 * POST /connect/ask/questions (Connect threads) are thin surfaces over the
 * same Ask module. The switch, the question cap, the daily cap and the audit
 * row are resolved HERE from ask.features and nowhere else, so a settings
 * change moves every door together and no door can drift into its own limits
 * or its own cost counting. The daily cap counts the ask_query audit rows
 * every door writes through askAuditContext, so asking through one door
 * spends the same allowance as asking through another.
 */
export const ASK_MAX_QUESTION_CHARS = 2000;

export const ASK_DOORS = [
  { id: 'ask', route: 'POST /ask' },
  { id: 'ai-ask', route: 'POST /ai/ask' },
  { id: 'connect-ask', route: 'POST /connect/ask/questions' },
] as const;
export type AskDoorId = (typeof ASK_DOORS)[number]['id'];

export interface AskCaps {
  enabled: boolean;
  max_question_chars: number;
  daily_questions_per_user: number;
  audit_all: boolean;
}

/** The caps in force from the ask.features row, identical for every door. */
export function resolveAskCaps(features: Record<string, unknown> | null | undefined): AskCaps {
  const f = features ?? {};
  const max = Number(f.max_question_chars ?? ASK_MAX_QUESTION_CHARS);
  const daily = Number(f.daily_questions_per_user ?? 100);
  return {
    enabled: f.enabled === true,
    max_question_chars: Number.isFinite(max) && max > 0 ? Math.min(ASK_MAX_QUESTION_CHARS, Math.floor(max)) : ASK_MAX_QUESTION_CHARS,
    daily_questions_per_user: Number.isFinite(daily) && daily >= 0 ? Math.floor(daily) : 100,
    audit_all: f.audit_all !== false,
  };
}

/** Item 131/139: contractors, vendors and guest access never reach AI/Ask/What-If.
 * The one pure rule lives in this contract so every door (POST /ask deterministic
 * intents included, POST /ai/ask, Connect Ask) refuses an external party before
 * any record read, queueing or model call -- not only inside AiService.runFeature.
 * ai-governance re-exports it for the gateway and the capability registry. */
const EXTERNAL_PARTY_ROLES = new Set([
  'contractor', 'vendor', 'guestaccess', 'guest_access', 'contractor_team_leader',
  'external', 'supplier',
]);
export function externalPartyRefusal(input: {
  role?: string | null; roles?: readonly string[] | null; party_type?: string | null;
}): string | null {
  const names = [input.role, input.party_type, ...(input.roles ?? [])]
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return names.some((n) => EXTERNAL_PARTY_ROLES.has(n))
    ? 'AI/Ask is internal only; contractor, vendor and guest access are refused at the gateway'
    : null;
}

/** The one external-party refusal, identical on every Ask door (403, before anything runs). */
export function assertAskInternalParty(roles: readonly string[] | null | undefined): void {
  const refused = externalPartyRefusal({ roles: roles ?? [] });
  if (refused) throw new ProblemException(403, 'action_forbidden', { detail: refused });
}

/** The one switch: Ask off in Settings stops every door with the same refusal. */
export function assertAskEnabled(caps: AskCaps): void {
  if (!caps.enabled) {
    throw new ProblemException(403, 'action_forbidden', { detail: 'Ask is off. An administrator can turn it on in Settings > Ask.' });
  }
}

/** The one question-length rule, checked before any model call or queueing on every door. */
export function assertQuestionWithinCap(caps: AskCaps, question: string): void {
  if (question.length > caps.max_question_chars) {
    throw problems.validation([
      { path: '/question', code: 'too_long', message: `The question is at most ${caps.max_question_chars} characters.` },
    ]);
  }
}

/** The one daily-cap refusal (0 = unlimited), counted on the shared ask_query audit rows. */
export function assertDailyCap(caps: AskCaps, usedToday: number): void {
  const cap = caps.daily_questions_per_user;
  if (cap > 0 && usedToday >= cap) {
    throw new ProblemException(429, 'rate_limited', {
      detail: `The daily Ask limit (${cap} questions) is reached. Try again tomorrow.`,
    });
  }
}

/**
 * The one audit row shape. The door is always named; the question text rides
 * only while audit_all is on. A project scope is not question content: when
 * the question named a project, `project_id` rides every scoped audit row
 * on every door (Connect queue row and answer row alike), audit_all or not,
 * so a scoped question is never audited as an unscoped one; a named
 * portfolio rides the same way as `portfolio_id`. This row is also
 * the daily-cap counter, which is what makes the cap one allowance across
 * the three doors.
 */
export function askAuditContext(
  caps: AskCaps,
  door: AskDoorId,
  engine: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  if (caps.audit_all) return { door, engine, ...extra };
  // cap_counted=false is counting metadata, not question content: it rides
  // even with audit_all off, or the bridge answer row would double-count.
  const kept: Record<string, unknown> = { door, engine };
  if (extra.project_id) kept.project_id = extra.project_id;
  if (extra.portfolio_id) kept.portfolio_id = extra.portfolio_id;
  if (extra.cap_counted === false) kept.cap_counted = false;
  return kept;
}

/**
 * Project scope (PMO39): a question may name one project
 * (`context.project_id` on POST /ask and POST /ai/ask, `project_id` on
 * POST /connect/ask/questions). The scope is enforced on the server on
 * every door, never by the screen: the caller must be a member of that
 * project (project_members) or a System Admin, and only records whose
 * site belongs to that project may be read, cited or counted. Global
 * master records (companies, warehouse items, people, contractors,
 * knowledge) belong to no project, so under a project scope they are
 * excluded fail-closed; the deterministic portfolio engines (KPI,
 * counts, checks, views) never run under a project scope at all. A
 * `confirmed` generated query was produced without a project scope, so
 * echoing it back under one is refused outright (422) instead of
 * silently re-running a portfolio count inside a project.
 */
export interface AskProjectScopedRecord { kind: string; id: string }

/** Record kind -> the one source table that ties it to a site/project. Kinds absent here have no project and never pass a project scope. */
const ASK_PROJECT_RECORD_SOURCES: Record<string, string> = {
  sites: 'site',
  registers: 'register', risks: 'register', issues: 'register', invoices: 'register',
  meetings: 'register', linked: 'register', 'register-record': 'register',
  documents: 'document', document: 'document',
  tasks: 'task', task: 'task',
  snags: 'snag',
};

/**
 * The confirmed-query refusal: a generated query is only ever offered
 * for a portfolio (unscoped) question, so `confirmed` together with a
 * project scope is a mismatched echo and never executes -- neither as
 * the model-path sites count nor as a deterministic portfolio engine.
 */
export function assertAskConfirmedNotProjectScoped(
  projectId: string | undefined,
  confirmed: unknown,
): void {
  if (projectId && confirmed !== undefined) {
    throw new ProblemException(422, 'validation_failed', {
      detail: 'A confirmed Ask query cannot run under a project scope. Ask the question again inside the project.',
    });
  }
}

/** The one membership refusal, identical on every door. */
export function assertAskProjectMember(ok: boolean): void {
  if (!ok) {
    throw new ProblemException(403, 'action_forbidden', {
      detail: 'Ask project scope needs membership in that project.',
    });
  }
}

/** The confirmed-query refusal under a portfolio scope, exactly as under a project scope. */
export function assertAskConfirmedNotPortfolioScoped(
  portfolioId: string | undefined,
  confirmed: unknown,
): void {
  if (portfolioId && confirmed !== undefined) {
    throw new ProblemException(422, 'validation_failed', {
      detail: 'A confirmed Ask query cannot run under a portfolio scope. Ask the question again inside the portfolio.',
    });
  }
}

/** The one portfolio membership refusal, identical on every door. */
export function assertAskPortfolioMember(ok: boolean): void {
  if (!ok) {
    throw new ProblemException(403, 'action_forbidden', {
      detail: 'Ask portfolio scope needs membership in that portfolio.',
    });
  }
}

/** Keep only the records proven inside the project (`source:id` keys from the db door's askProjectScopeQuery). */
export function filterToAskProjectScope<T extends AskProjectScopedRecord>(
  records: readonly T[],
  inProject: ReadonlySet<string>,
): T[] {
  return records.filter((r) => {
    const source = ASK_PROJECT_RECORD_SOURCES[r.kind];
    return source !== undefined && inProject.has(`${source}:${r.id}`);
  });
}

/**
 * Portfolio scope (items 69-77/130-136): a question may name one portfolio
 * (`context.portfolio_id` on POST /ask and POST /ai/ask, `portfolio_id` on
 * POST /connect/ask/questions). The scope is enforced on the server on
 * every door, never by the screen: the caller must be a member of that
 * portfolio (pmo_portfolio_members) or a System Admin, and only records
 * whose site belongs to a project of that portfolio may be read, cited or
 * counted. Global master records belong to no portfolio, so under a
 * portfolio scope they are excluded fail-closed; the deterministic
 * portfolio engines never run under a portfolio scope at all, and a
 * `confirmed` generated query is refused outright (422). The audit row
 * carries `portfolio_id` on every door, audit_all or not, and the
 * ai_calls stamp carries it too, so a scoped run is never audited as an
 * unscoped one and one portfolio's runs are isolated from another's.
 */
export function filterToAskPortfolioScope<T extends AskProjectScopedRecord>(
  records: readonly T[],
  inPortfolio: ReadonlySet<string>,
): T[] {
  return filterToAskProjectScope(records, inPortfolio);
}
