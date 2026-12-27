/**
 * Human-in-the-loop policy for AI write proposals (99985; items 130-131,
 * decision 562).
 *
 * can_execute is false, hard, server-side: no scope relaxation, QC pass or
 * low-risk classification ever lets a proposal run by itself. Every AI
 * proposal waits for the asker's explicit human approval, whatever the
 * scope setting says. QC is a quality gate, not a human decision. The
 * sensitive classification below only adds reasons and scrutiny; it is no
 * longer a gate between auto-execution and approval, because there is no
 * auto-execution.
 */
export interface HitlVerdict {
  sensitive: boolean;
  /** Machine-readable reasons, shown to the asker; never contains field values. */
  reasons: string[];
  /** True when a human must approve before anything executes. */
  approvalRequired: boolean;
}

const SENSITIVE_FIELD =
  /(amount|price|cost|budget|salary|wage|payment|invoice|bank|iban|account_no|tax|discount|total|balance|password|secret|token|api_?key|private_?key|credential|national|passport|identity|phone|mobile|email|address|birth|medical|health|salary|compensation)/i;
const SENSITIVE_REGISTER =
  /(invoice|payment|financial|finance|budget|custody|salary|payroll|bank|contract|procurement|purchase|tender|bid)/i;
const SENSITIVE_TEXT =
  /\b(password|secret|token|api[_ -]?key|private[_ -]?key|iban|bank account|salary)\b/i;

/** Classify one closed proposal. Pure: no I/O, no values echoed back. */
export function classifyProposal(scope: string, proposal: Record<string, unknown>): HitlVerdict {
  const reasons: string[] = [];
  const kind = typeof proposal.kind === 'string' ? proposal.kind : '';
  if (scope === 'status_moves' || kind === 'record_transition' || kind === 'task_transition') {
    reasons.push('status_move');
  }
  if (scope === 'documents' || kind === 'task_document') reasons.push('document_attachment');
  const registerKey = typeof proposal.register_key === 'string' ? proposal.register_key : '';
  if (registerKey && SENSITIVE_REGISTER.test(registerKey)) reasons.push('sensitive_register');
  const body = proposal.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const field of Object.keys(body as Record<string, unknown>)) {
      if (SENSITIVE_FIELD.test(field)) reasons.push(`sensitive_field:${field.slice(0, 60)}`);
    }
  }
  const text = typeof proposal.text === 'string' ? proposal.text : '';
  if (text && SENSITIVE_TEXT.test(text)) reasons.push('sensitive_text');
  const sensitive = reasons.length > 0;
  return { sensitive, reasons, approvalRequired: true };
}

