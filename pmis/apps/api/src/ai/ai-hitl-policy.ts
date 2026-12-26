/**
 * Human-in-the-loop policy for AI write proposals (99985; items 130-131,
 * decision 562; item 37 maker-checker, forward migration 999696).
 *
 * can_execute is false, hard, server-side: no scope relaxation, QC pass or
 * low-risk classification ever lets a proposal run by itself. Every AI
 * proposal waits for the asker's explicit human approval, whatever the
 * scope setting says. QC is a quality gate, not a human decision.
 *
 * Item 37 adds two hard rules on top, neither relaxable by any setting:
 *  - Maker-checker: a sensitive write (Asset, Custody, Contract, Financial
 *    or Operational State target, or a sensitive field) needs a second,
 *    independent approver (a different ai.write holder) before the asker
 *    may settle it. The database door enforces the same rule
 *    (ai_write_sensitive in 999696), so bypassing this layer changes
 *    nothing. Low-risk drafts keep the normal single human review.
 *  - Hard AI ban: AI may never propose issuing PAC/FAC, transferring
 *    custody or releasing retention. Such a proposal is refused outright,
 *    before it is stored; no approval, maker-checker or setting lifts it.
 *    Merely mentioning PAC/FAC in a comment is not issuance and is not
 *    banned; writing into a sovereign register or carrying a sovereign
 *    action field is.
 */
export interface HitlVerdict {
  sensitive: boolean;
  /** Machine-readable reasons, shown to the asker; never contains field values. */
  reasons: string[];
  /** True when a human must approve before anything executes. */
  approvalRequired: boolean;
  /** Item 37: a second, independent approver is mandatory before settling. */
  makerCheckerRequired: boolean;
  /** Item 37: PAC/FAC issuance, custody transfer or retention release. Refused outright. */
  hardBanned: boolean;
  /** Machine-readable ban reasons; empty unless hardBanned. */
  banReasons: string[];
}

const SENSITIVE_FIELD =
  /(amount|price|cost|budget|salary|wage|payment|invoice|bank|iban|account_no|tax|discount|total|balance|password|secret|token|api_?key|private_?key|credential|national|passport|identity|phone|mobile|email|address|birth|medical|health|compensation|retention|custody|asset|serial)/i;
/** Item 37 sensitive target categories, named so the reason says which axis fired. */
const SENSITIVE_CATEGORIES: Array<[string, RegExp]> = [
  ['asset', /(asset|warehouse|serial|inventory|spare)/i],
  ['custody', /(custody|handover)/i],
  ['contract', /(contract|procurement|purchase|tender|bid|vendor|supplier)/i],
  ['financial', /(invoice|payment|financial|finance|budget|salary|payroll|bank|retention|billing)/i],
  ['operational', /(operational|operations|maintenance|ticket|incident|outage|sla|noc|permit|work_order)/i],
];
const SENSITIVE_TEXT =
  /\b(password|secret|token|api[_ -]?key|private[_ -]?key|iban|bank account|salary)\b/i;
/**
 * Sovereign registers: a write into one of these IS the sovereign act
 * (issuing the certificate, transferring custody, releasing retention),
 * so AI proposing it is banned, not merely checked. Segment-bounded so
 * a register like "pacific_sites" never matches "pac".
 */
const SOVEREIGN_REGISTER =
  /(^|[._-])(pac|fac|custody|retention|handover)([._-]|$)|custody_transfer|retention_release|handover_batch/i;
/** Sovereign action fields anywhere in the proposed body, any scope. */
const SOVEREIGN_FIELD =
  /(^|[._-])(pac|fac)([._-]|$)|pac_(issue|issued|date|status)|fac_(issue|issued|date|status)|custody_(transfer|owner|handover)|retention_(release|released|amount)|contract_owner|operational_custody/i;

/**
 * Every field name in the proposed body, at any depth (nested objects and
 * arrays of objects included), bounded so a hostile payload cannot make
 * classification unbounded. Names only; values are never read or echoed.
 */
function bodyFieldNames(body: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, depth: number): void => {
    if (depth > 8 || out.length >= 500 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const item of v.slice(0, 100)) walk(item, depth + 1);
      return;
    }
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      out.push(k);
      walk(child, depth + 1);
    }
  };
  walk(body, 0);
  return out;
}

/**
 * Classify one closed proposal. Pure: no I/O, no values echoed back.
 * The target names the register for status moves whose payload carries no
 * register_key; it is classified exactly like a payload register_key, so
 * the API verdict and the database door (999696/999697) cannot disagree.
 */
export function classifyProposal(
  scope: string,
  proposal: Record<string, unknown>,
  target?: Record<string, unknown> | null,
): HitlVerdict {
  const reasons: string[] = [];
  const banReasons: string[] = [];
  const kind = typeof proposal.kind === 'string' ? proposal.kind : '';
  const registerKey =
    typeof proposal.register_key === 'string' && proposal.register_key
      ? proposal.register_key
      : typeof target?.register_key === 'string'
        ? target.register_key
        : '';
  const bodyFields = bodyFieldNames(proposal.body);

  // Hard ban first: sovereign register write (comments only mention, they
  // do not issue/transfer/release) or a sovereign action field.
  if (registerKey && scope !== 'comments' && kind !== 'comment_record' && SOVEREIGN_REGISTER.test(registerKey)) {
    banReasons.push('sovereign_register');
  }
  for (const field of bodyFields) {
    if (SOVEREIGN_FIELD.test(field)) banReasons.push(`sovereign_field:${field.slice(0, 60)}`);
  }

  if (scope === 'status_moves' || kind === 'record_transition' || kind === 'task_transition') {
    reasons.push('status_move');
  }
  if (scope === 'documents' || kind === 'task_document') reasons.push('document_attachment');
  if (registerKey) {
    for (const [category, pattern] of SENSITIVE_CATEGORIES) {
      if (pattern.test(registerKey)) reasons.push(`sensitive_${category}`);
    }
  }
  for (const field of bodyFields) {
    if (SENSITIVE_FIELD.test(field)) reasons.push(`sensitive_field:${field.slice(0, 60)}`);
  }
  const text = typeof proposal.text === 'string' ? proposal.text : '';
  if (text && SENSITIVE_TEXT.test(text)) reasons.push('sensitive_text');
  const uniqueReasons = [...new Set(reasons)];
  const sensitive = uniqueReasons.length > 0;
  return {
    sensitive,
    reasons: uniqueReasons,
    approvalRequired: true,
    // Every sensitive write gets the independent checker; low-risk
    // drafts (no reason fired) keep normal single human review.
    makerCheckerRequired: sensitive,
    hardBanned: banReasons.length > 0,
    banReasons: [...new Set(banReasons)],
  };
}
