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
  if (caps.audit_all) return { door, engine, ...extra };
  return extra.project_id ? { door, engine, project_id: extra.project_id } : { door, engine };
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
export const ASK_PROJECT_RECORD_SOURCES: Record<string, string> = {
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

/** Keep only the records proven inside the project (`source:id` keys from askProjectScopeQuery). */
export function filterToAskProjectScope<T extends AskProjectScopedRecord>(
  records: readonly T[],
  inProject: ReadonlySet<string>,
): T[] {
  return records.filter((r) => {
    const source = ASK_PROJECT_RECORD_SOURCES[r.kind];
    return source !== undefined && inProject.has(`${source}:${r.id}`);
  });
}

/** Membership probe: the project exists and the caller is a System Admin or a project member. */
export function askProjectMemberQuery(projectId: string): { text: string; values: unknown[] } {
  return {
    text: `SELECT EXISTS (
             SELECT 1 FROM projects p
             WHERE p.id = $1::uuid
               AND (public.app_actor_is_system_admin()
                    OR EXISTS (SELECT 1 FROM project_members pm
                               WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
           ) AS ok`,
    values: [projectId],
  };
}

/**
 * Which of the given record ids belong to the project, as `source:id`
 * keys. A record reaches the answer only through its site's project;
 * register records answer to both their row id and their entity id
 * (the meetings group names the entity). Row security still applies
 * beneath: this only narrows what the caller could already read.
 */
export function askProjectScopeQuery(
  projectId: string,
  ids: readonly string[],
): { text: string; values: unknown[] } {
  return {
    text: `SELECT 'site:' || s.id::text AS k FROM sites s
             WHERE s.project_id = $1::uuid AND s.id::text = ANY($2::text[])
           UNION
           SELECT 'register:' || r.id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = $1::uuid AND r.id::text = ANY($2::text[])
           UNION
           SELECT 'register:' || r.entity_id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = $1::uuid AND r.entity_id::text = ANY($2::text[])
           UNION
           SELECT 'document:' || f.id::text FROM document_files f
             JOIN document_slots sl ON sl.id = f.slot_id
             JOIN sites s ON s.id = sl.site_id
             WHERE s.project_id = $1::uuid AND f.id::text = ANY($2::text[])
           UNION
           SELECT 'task:' || t.id::text FROM task_instances t
             JOIN sites s ON s.id = t.site_id
             WHERE s.project_id = $1::uuid AND t.id::text = ANY($2::text[])
           UNION
           SELECT 'snag:' || sg.id::text FROM snags sg
             JOIN sites s ON s.id = sg.site_id
             WHERE s.project_id = $1::uuid AND sg.id::text = ANY($2::text[])`,
    values: [projectId, [...ids]],
  };
}

/** Structural slice of the request transaction the project-scope probes run on (actor + row security beneath). */
export interface AskProjectQueryTx {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}

/** PMO39: the named project exists and the caller is a member (or System Admin), else the one 403 — identical on every door. */
export async function assertAskProjectScope(tx: AskProjectQueryTx, projectId: string): Promise<void> {
  const q = askProjectMemberQuery(projectId);
  const rows = await tx.$queryRawUnsafe<{ ok: boolean }[]>(q.text, ...q.values);
  assertAskProjectMember(rows[0]?.ok === true);
}

/** PMO39: the `source:id` keys of these records that belong to the project. */
export async function askProjectRecordKeys(
  tx: AskProjectQueryTx,
  projectId: string,
  records: readonly AskProjectScopedRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const q = askProjectScopeQuery(projectId, records.map((r) => r.id));
  const rows = await tx.$queryRawUnsafe<{ k: string }[]>(q.text, ...q.values);
  return new Set(rows.map((r) => r.k));
}
