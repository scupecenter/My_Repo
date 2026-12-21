import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import type { DbDoorService } from '../platform/db-door';

export const SOD_DEFAULT = {
  enabled: false, // off by default (full-settings rule); an admin enables it in Settings > Approval engine
  registers: [], // empty = every register/scope (the retest self-approval case was a risk record, outside the old finance-only list)
  apply_to_admins: true, break_glass_allowed: true,
};

/**
 * Separation of duties (approvals.separation_of_duties, seeded by 9920): the creator/submitter may not
 * review or approve their own record. Scope keys: a register key, 'workflow_tasks' (wf_review/wf_approve,
 * creator = latest submitter) or 'site_creation' (site drafts, creator = created_by). An empty registers
 * list means every scope. Applies to System Admins too unless apply_to_admins is off. Break-glass needs an
 * explicit reason + step-up and is written into the decision note. Returns the note to record.
 */
export async function assertSeparationOfDuties(
  door: DbDoorService, auth: AuthContext, scopeKey: string, creatorId: string | null,
  breakGlassReason: string | undefined, stepOk: boolean, note: string | null,
): Promise<string | null> {
  if (!creatorId || creatorId !== auth.user.id) return note;
  const rows = await door.rawRows<{ value: Record<string, unknown> }>(
    Prisma.sql`SELECT value FROM settings WHERE key = 'approvals.separation_of_duties'`);
  const cfg = rows[0]?.value ?? SOD_DEFAULT;
  const regs = Array.isArray(cfg.registers) ? cfg.registers : [];
  const applies = cfg.enabled === true && (regs.length === 0 || regs.includes(scopeKey))
    && !(auth.state.isAdmin && cfg.apply_to_admins === false);
  if (!applies) return note;
  if (!(cfg.break_glass_allowed === true && breakGlassReason && stepOk)) {
    throw new ProblemException(403, 'self_approval_forbidden', {
      detail: 'Separation of duties: the person who created or submitted this cannot approve it. Another approver must decide, or use break-glass with a reason and re-authentication.',
      extra: { register_key: scopeKey, break_glass_allowed: cfg.break_glass_allowed === true },
    });
  }
  return `[break-glass self-approval] ${breakGlassReason}${note ? ` — ${note}` : ''}`.slice(0, 2000);
}
