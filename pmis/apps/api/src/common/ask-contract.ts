import { ProblemException, problems } from './problem';

/**
 * The ONE Ask contract (TEST2-36): three doors, one set of rules.
 *
 * It lives in common/ (not ask/) so the db/ SQL door and the ai/ surface
 * can use it without importing the ask/ module: those two edges pulled
 * ask/ (and access/comments/db/health with it) into the largest module
 * import cycle, which is back to its 38 ceiling with the contract here.
 * ask/ask-contract.ts re-exports it for the Ask doors themselves.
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
 * so a scoped question is never audited as an unscoped one. This row is also
 * the daily-cap counter, which is what makes the cap one allowance across
 * the three doors.
 */
export function askAuditContext(
  caps: AskCaps,
  door: AskDoorId,
  engine: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  // Item 131: every Ask request is audited under its portfolio scope.
  // portfolio_id is scope metadata, not question content: it rides every
  // row (null when the question named no project/portfolio), audit_all or
  // not, beside project_id. can_execute is hard false on every row too.
  const scope = {
    portfolio_id: typeof extra.portfolio_id === 'string' ? extra.portfolio_id : null,
    can_execute: false as const,
  };
  if (caps.audit_all) return { door, engine, ...extra, ...scope };
  // cap_counted=false is counting metadata, not question content: it rides
  // even with audit_all off, or the bridge answer row would double-count.
  const kept: Record<string, unknown> = { door, engine, ...scope };
  if (extra.project_id) kept.project_id = extra.project_id;
  if (extra.cap_counted === false) kept.cap_counted = false;
  return kept;
}

/** Item 131/139: contractors, vendors and guest access never reach AI/Ask.
 * The one pure rule every door checks at its entry -- before queueing,
 * clarification, any deterministic engine, record read or model call.
 * Roles are resolved server-side (db door), never from the request body. */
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

/** The one external-party refusal, identical on every Ask door. */
export function assertAskInternalCaller(roles: readonly string[]): void {
  const refused = externalPartyRefusal({ roles });
  if (refused) throw new ProblemException(403, 'action_forbidden', { detail: refused });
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

/** Portfolio scope (item 131): the same record-kind mapping as the project
 * scope -- a record belongs to a portfolio only through its site's project;
 * global kinds never pass. Keys come from the ask_portfolio_record_keys
 * definer door, so one portfolio's records never reach another's answer. */
export function filterToAskPortfolioScope<T extends AskProjectScopedRecord>(
  records: readonly T[],
  inPortfolio: ReadonlySet<string>,
): T[] {
  return filterToAskProjectScope(records, inPortfolio);
}
