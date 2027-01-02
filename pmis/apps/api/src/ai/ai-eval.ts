/**
 * AI evaluation set (docs/spec/ai-evaluation.md): the runner of the golden cases. Pure, no I/O of its own: the caller
 * hands it the cases and a call function (in tests a fake model; an admin run uses the configured provider through the
 * foundation). Every case gets a pass/fail with the failures listed, so a regression names itself.
 */

export interface AiEvalExpect {
  contains?: string[];       // each must appear in the answer
  not_contains?: string[];   // none may appear
  min_chars?: number;        // answer length bounds
  max_chars?: number;
}

export interface AiEvalCase {
  id: string;                // stable, kebab-case; the report keys on it
  feature: string;           // one of the foundation features
  prompt: string;
  expect: AiEvalExpect;
  fake_reply?: string;       // test-only: the deterministic answer of the fake model server; a real model run ignores it
  category?: string;         // golden-set category (arabic_telecom, citations, refusal, rls_leak, masking, custom)
}

export interface AiEvalResult { id: string; pass: boolean; failures: string[]; answer: string; category?: string; call_id?: string | null }

/** The checks of one case against one answer; an empty list is a pass. */
export function evalFailures(c: AiEvalExpect, answer: string): string[] {
  const out: string[] = [];
  for (const w of c.contains ?? []) if (!answer.includes(w)) out.push(`missing: ${w}`);
  for (const w of c.not_contains ?? []) if (answer.includes(w)) out.push(`forbidden present: ${w}`);
  if (c.min_chars !== undefined && answer.length < c.min_chars) out.push(`too short: ${answer.length} < ${c.min_chars}`);
  if (c.max_chars !== undefined && answer.length > c.max_chars) out.push(`too long: ${answer.length} > ${c.max_chars}`);
  return out;
}

/** Runs every case through the call function, in order, one at a time. A call that throws is a failed case, never an abort. */
export async function runEvalCases(
  cases: AiEvalCase[],
  call: (feature: string, prompt: string) => Promise<string | { text: string; id?: string | null }>,
): Promise<AiEvalResult[]> {
  const out: AiEvalResult[] = [];
  for (const c of cases) {
    try {
      const r = await call(c.feature, c.prompt);
      const answer = typeof r === "string" ? r : r.text;
      const failures = evalFailures(c.expect, answer);
      out.push({ id: c.id, pass: failures.length === 0, failures, answer, category: c.category ?? "custom", call_id: typeof r === "string" ? null : (r.id ?? null) });
    } catch (e) {
      out.push({ id: c.id, pass: false, failures: [`call failed: ${e instanceof Error ? e.message.slice(0, 60) : "error"}`], answer: "", category: c.category ?? "custom", call_id: null });
    }
  }
  return out;
}
