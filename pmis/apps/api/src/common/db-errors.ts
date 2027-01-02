import { Prisma } from '../generated/prisma/client';
import { ProblemException, FieldError, problems, type ErrorCode } from './problem';

interface PgInfo {
  sqlstate?: string;
  message: string;
}

/** Pulls the PostgreSQL SQLSTATE and message out of the shapes Prisma wraps them in. */
export function pgInfo(e: unknown): PgInfo | null {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = (e.meta ?? {}) as { code?: unknown; message?: unknown; target?: unknown; driverAdapterError?: { cause?: Record<string, unknown> } };
    // Prisma 7 (driver adapter): the SQLSTATE and message live nested under
    // meta.driverAdapterError.cause.{code,originalCode,message,originalMessage}.
    // Prisma 6 put them flat in meta.{code,message}. Read both shapes.
    const cause = meta.driverAdapterError?.cause ?? {};
    const cCode = typeof cause.code === 'string' ? cause.code : typeof cause.originalCode === 'string' ? cause.originalCode : undefined;
    const cMessage = typeof cause.message === 'string' ? cause.message : typeof cause.originalMessage === 'string' ? cause.originalMessage : undefined;
    const message = typeof meta.message === 'string' ? meta.message : cMessage ?? e.message;
    let sqlstate = typeof meta.code === 'string' && /^[0-9A-Z]{5}$/.test(meta.code) ? meta.code : undefined;
    if (!sqlstate && cCode && /^[0-9A-Z]{5}$/.test(cCode)) sqlstate = cCode;
    if (!sqlstate && e.code === 'P2002') sqlstate = '23505';
    if (!sqlstate) {
      const m = /SQLSTATE[^0-9A-Z]*([0-9A-Z]{5})/.exec(e.message) ?? /code: "([0-9A-Z]{5})"/.exec(e.message) ?? /Code: `([0-9A-Z]{5})`/.exec(e.message);
      sqlstate = m?.[1];
    }
    const target = Array.isArray(meta.target) ? meta.target.join(',') : typeof meta.target === 'string' ? meta.target : '';
    return { sqlstate, message: `${message} ${target}`.trim() };
  }
  if (e instanceof Prisma.PrismaClientUnknownRequestError) {
    const m = /SQLSTATE[^0-9A-Z]*([0-9A-Z]{5})/.exec(e.message) ?? /code: "([0-9A-Z]{5})"/.exec(e.message) ?? /Code: `([0-9A-Z]{5})`/.exec(e.message);
    return { sqlstate: m?.[1], message: e.message };
  }
  return null;
}

const FIELD_BY_CONSTRAINT: [RegExp, string][] = [
  [/departments_code_key|departments.*\(code\)|\(code\)=|roles_code_key|permission_profiles_code_key/i, '/code'],
  [/users_email_key|\(email\)|\bemail\b/i, '/email'],
  [/users_employee_id_key|\(employee_id\)|employee_id/i, '/employee_id'],
  [/users_phone_key|users_phone_e164|\(phone\)|\bphone\b/i, '/phone'],
];

function duplicateField(message: string): string | undefined {
  return FIELD_BY_CONSTRAINT.find(([re]) => re.test(message))?.[1];
}

const WF_RE = /wf:([a-z_]+):(\{.*\})/s;

/** Errors of the wf_* functions (migration 0015) arrive as P0001 with the message `wf:<code>:<json>`. */
export function mapWfError(message: string): ProblemException | null {
  const m = WF_RE.exec(message);
  if (!m) return null;
  let extra: Record<string, unknown> = {};
  try {
    extra = JSON.parse(m[2] as string) as Record<string, unknown>;
  } catch {
    /* no details */
  }
  const detail = typeof extra.detail === 'string' ? extra.detail : undefined;
  switch (m[1]) {
    case 'not_found':
      return new ProblemException(404, 'not_found', { detail: detail ?? 'The task does not exist or is not visible to you.' });
    case 'duplicate':
      return new ProblemException(409, 'duplicate', {
        detail: detail ?? 'It exists already.',
        extra: typeof extra.existing_id === 'string' ? { existing_id: extra.existing_id } : undefined,
      });
    case 'precondition_failed':
      return new ProblemException(412, 'precondition_failed', { detail: detail ?? 'The task changed since you read it. Reload and try again.' });
    case 'mail_off':
      // 2200 (0.15.75): the Mail section switch is off; the person may still ask for the section (the same shape as the module switches)
      return new ProblemException(409, 'mail_off', { detail: detail ?? 'The Mail section is off for this company. A System Admin turns it on in Settings → Mail.' });
    case 'action_forbidden':
      return new ProblemException(403, 'action_forbidden', { detail: detail ?? 'You are not allowed to do this.' });
    case 'email_in_disabled':
    case 'email_in_unauthorized':
    case 'email_in_sender_blocked':
    case 'email_in_auth_failed':
      // 0901: the inbound-mail door refuses (off, wrong token, sender not allowlisted, SPF/DKIM not pass)
      return new ProblemException(403, m[1], { detail: detail ?? 'The message was not accepted.' });
    case 'not_eligible_holder':
      return new ProblemException(403, 'not_eligible_holder', { detail: detail ?? 'You are not a holder of the level the task is at.' });
    case 'already_claimed':
      return new ProblemException(409, 'already_claimed', { detail: 'Another holder has claimed this level.', extra: { claimed_by: { id: extra.claimed_by } } });
    case 'invalid_transition':
      return new ProblemException(409, 'invalid_transition', {
        detail: detail ?? 'This is not possible in the current state.',
        // 0122: the Master file was already applied by another run; a System Admin may re-apply it with direct approval
        extra: extra.already_applied === true && typeof extra.applied_run_id === 'string' ? { already_applied: true, applied_run_id: extra.applied_run_id }
          : extra.reason === 'approval_limit_exceeded' ? { reason: 'approval_limit_exceeded', limit: extra.limit, next_level: extra.next_level ?? null } : undefined,
      });
    case 'legal_hold':
      // 1370: a file or a site under a legal hold cannot be withdrawn, moved or voided until the hold is released
      return new ProblemException(409, 'legal_hold', { detail: detail ?? 'This is under a legal hold.', extra: typeof extra.hold_id === 'string' ? { hold_id: extra.hold_id } : undefined });
    case 'restricted_document':
      // 1902: a restricted file opens for its uploader, the holders of its task, document_types viewers and the System Admin only
      return new ProblemException(403, 'restricted_document', { detail: detail ?? 'This document is restricted.' });
    case 'register_locked':
      // 0103 (0.15.22): a locked register record or column: only a System Admin changes it until it is unlocked
      return new ProblemException(403, 'register_locked', { detail: detail ?? 'This is locked: only a System Admin can change it.', extra: typeof extra.field === 'string' ? { field: extra.field } : undefined });
    case 'batch_processing':
      // 0074: a big New sites batch is being sent or approved in the background; a second send, a decision or a discard waits for its end
      return new ProblemException(409, 'batch_processing', {
        detail: detail ?? 'The batch is being processed. Wait until it ends.',
        extra: { rows_done: typeof extra.rows_done === 'number' ? extra.rows_done : null, rows_total: typeof extra.rows_total === 'number' ? extra.rows_total : null },
      });
    case 'upload_processing':
      // 0083: the same file of the same person is already being staged (or compared) in the background
      return new ProblemException(409, 'upload_processing', {
        detail: detail ?? 'This file is already being checked. Wait until it ends.',
        extra: { upload_id: typeof extra.upload_id === 'string' ? extra.upload_id : null, ...(typeof extra.run_id === 'string' ? { run_id: extra.run_id } : {}) },
      });
    case 'vehicle_already_reserved':
      // 0076: the btree_gist exclusion of vehicle_reservations (or the check before it) refused an overlapping reservation
      return new ProblemException(409, 'vehicle_already_reserved', { detail: detail ?? 'The vehicle is already reserved for overlapping dates.' });
    case 'override_not_revertible':
      // 0088: the task date or the site no longer holds what the admin override set, or the override was reverted already
      return new ProblemException(409, 'override_not_revertible', { detail: detail ?? 'This override can no longer be reverted.' });
    case 'note_required':
      return new ProblemException(422, 'note_required', { detail: 'A rejection needs a note.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    case 'week_locked':
      // ENG-12 (migration 1452): the timesheet week is submitted or approved, so its entries no longer change (contract 0.15.1452: 409 week_locked)
      return new ProblemException(409, 'week_locked', { detail: detail ?? 'This week is submitted and locked.' });
    case 'timer_running':
      // ENG-12 (migration 1452): one running timer per person (contract 0.15.1452: 409 timer_running)
      return new ProblemException(409, 'timer_running', { detail: detail ?? 'A timer is already running. Stop it first.' });
    case 'timer_not_running':
      // ENG-12 (migration 1452): stop with no running timer (contract 0.15.1452: 404)
      return new ProblemException(404, 'timer_not_running', { detail: detail ?? 'No timer is running.' });
    case 'mandatory_slots_missing':
    case 'mandatory_fields_missing':
      return new ProblemException(422, m[1], {
        detail: m[1] === 'mandatory_slots_missing' ? 'Mandatory document slots are missing.' : 'Mandatory fields are missing.',
        extra: { missing: Array.isArray(extra.missing) ? extra.missing : [] },
      });
    case 'self_approval_forbidden':
      // D230b (migration 0056): the raiser, finder or fixer of a QC snag may not approve its closure
      return new ProblemException(403, 'self_approval_forbidden', { detail: detail ?? 'You may not approve this yourself.' });
    case 'procurement_pending':
      // 0824: a field trip waits for the site's procurement to be approved first
      return new ProblemException(422, 'procurement_pending', { detail: detail ?? 'Procurement at this site is not approved yet: the purchase orders come before a field trip.' });
    case 'permit_missing':
      // 0824: a field trip waits for a registered access permit or permit request at the site (access is the last prerequisite)
      return new ProblemException(422, 'permit_missing', { detail: detail ?? 'The site has no registered access permit or permit request yet: access comes before a field trip.' });
    case 'document_rule_pending':
      // Q226 (migration 0056): a conditional document whose rule cannot be decided yet blocks the approval
      return new ProblemException(422, 'document_rule_pending', {
        detail: detail ?? 'A document rule cannot be decided yet.',
        extra: { missing: Array.isArray(extra.missing) ? extra.missing : [] },
      });
    case 'open_snags':
      return new ProblemException(422, 'open_snags', {
        detail: `This acceptance cannot be submitted or approved while ${String(extra.count ?? 'some')} open ${typeof extra.scope === 'string' ? `${extra.scope} ` : ''}snag(s) remain on the site.`,
        extra: { count: Number(extra.count ?? 0), ...(typeof extra.scope === 'string' ? { scope: extra.scope } : {}) },
      });
    case 'empty_cell':
      return new ProblemException(422, 'empty_cell', {
        detail: detail ?? 'Every level in use needs at least one holder.',
        extra: { cells: Array.isArray(extra.cells) ? extra.cells : [] },
      });
    case 'step_up_required':
      return new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: 'password' });
    case 'rate_limited': {
      // 0143: the cooldown of POST /me/notify-admins, decided by the database (me_notify_admins)
      const after = Math.max(1, Math.ceil(Number(extra.retry_after ?? 60)) || 60);
      return new ProblemException(429, 'rate_limited', { detail: detail ?? 'You asked a moment ago. Try again later.', headers: { 'Retry-After': String(after) } });
    }
    case 'delegate_forbidden':
      // 0145: a change that only a System Admin acting without delegation may make (the security and system rows of the notification policy)
      return new ProblemException(403, 'delegate_forbidden', { detail: detail ?? 'Only a System Admin acting without delegation may do this.' });
    case 'insufficient_stock':
    case 'item_in_use':
      return new ProblemException(422, m[1], {
        detail: detail ?? (m[1] === 'item_in_use' ? 'The item is in use.' : 'Not enough stock.'),
        errors: Array.isArray(extra.errors) ? (extra.errors as FieldError[]) : [],
      });
    case 'template_rejected':
      return new ProblemException(422, 'template_rejected', {
        detail: detail ?? 'This file is not an approved template.',
        extra: typeof extra.reason === 'string' ? { reason: extra.reason } : undefined,
        commit: true,
      });
    case 'team_scope_mismatch':
      // Q97 (migration 0043): the team's specialization does not match the Procurement order scope in the Settings match table
      return new ProblemException(422, 'team_scope_mismatch', {
        detail: detail ?? 'The team does not match the order scope.',
        errors: Array.isArray(extra.errors) ? (extra.errors as FieldError[]) : [],
        extra: { order_scope: typeof extra.scope === 'string' ? extra.scope : null, team_specialization: typeof extra.specialization === 'string' ? extra.specialization : null },
      });
    case 'scope_scenario_conflict':
      // Q3 (migration 0052): the scenario makes a task N/A while the scope flags say the work exists; review before the scope is applied
      return new ProblemException(422, 'scope_scenario_conflict', {
        detail: detail ?? 'The scenario and the scope flags disagree.',
        extra: { conflicts: Array.isArray(extra.conflicts) ? extra.conflicts : [] },
      });
    case 'list_not_configured':
      // 0057 (Q104): a critical list of the register has no active value yet; approval waits for the System Admin
      return new ProblemException(422, 'list_not_configured', {
        detail: detail ?? 'A critical list of this register has no value yet.',
        extra: { lists: Array.isArray(extra.lists) ? extra.lists : [] },
      });
    case 'plan_locked':
      // 0149 (W7): the day of the Daily Plan is locked; only an admin override reopens it
      return new ProblemException(409, 'plan_locked', { detail: detail ?? 'The day is locked: only an admin override reopens it.' });
    case 'freeze_active':
      return new ProblemException(409, 'freeze_active', { detail: detail ?? 'Structural changes are frozen.' });
    case 'column_in_use':
      // 0133 (0.15.43): a Site Master column that holds values is never deleted; deactivate it
      return new ProblemException(409, 'column_in_use', {
        detail: detail ?? 'The column holds values: deactivate it instead.',
        extra: { why: typeof extra.why === 'string' ? extra.why : null, count: Number(extra.count ?? 0) },
      });
    case 'input_already_mapped':
    case 'field_already_mapped':
      // 0133 (0.15.43): the task input or the site field already fills a Master column
      return new ProblemException(409, m[1], { detail: detail ?? 'This source already fills a Master column.' });
    case 'system_field':
      return new ProblemException(409, 'system_field', { detail: detail ?? 'This column is protected.', extra: { reason: typeof extra.reason === 'string' ? extra.reason : null } });
    case 'conversion_blocked':
    case 'conversion_unconfirmed':
      return new ProblemException(409, m[1], { detail: detail ?? 'The values must be converted.', extra: { conversion: extra.conversion ?? null } });
    case 'section_not_empty':
      return new ProblemException(409, 'section_not_empty', { detail: detail ?? 'The section still holds columns.', extra: { count: Number(extra.count ?? 0) } });
    case 'stale_preview':
      return new ProblemException(409, 'stale_preview', { detail: detail ?? 'The preview is out of date. Preview again.' });
    case 'workflow_invalid':
      return new ProblemException(422, 'workflow_invalid', { detail: detail ?? 'The version cannot be published.', extra: { problems: Array.isArray(extra.problems) ? extra.problems : [] } });
    case 'master_impact_unconfirmed':
      return new ProblemException(422, 'master_impact_unconfirmed', {
        detail: detail ?? 'Confirm the Master impact to continue.', extra: { confirmation_phrase: typeof extra.confirmation_phrase === 'string' ? extra.confirmation_phrase : 'master-impact' },
      });
    case 'data_reset': {
      // 0146 (0.15.62): the doors of the project data reset name their own status and code
      const status = [403, 404, 409, 412, 422, 503].includes(Number(extra.status)) ? Number(extra.status) : 409;
      const code = (typeof extra.code === 'string' && /^[a-z_]{3,40}$/.test(extra.code) ? extra.code : 'invalid_transition') as ErrorCode;
      const errors = extra.errors;
      const rest = Object.fromEntries(Object.entries(extra).filter(([k]) => !['status', 'code', 'detail', 'errors'].includes(k)));
      return new ProblemException(status, code, {
        detail: detail ?? 'This is not possible in the current state.',
        errors: Array.isArray(errors) ? (errors as FieldError[]) : undefined,
        extra: Object.keys(rest).length > 0 ? rest : undefined,
      });
    }
    case 'last_admin':
      // 9103: deactivating the registry row of the last active System Admin
      return new ProblemException(409, 'last_admin', { detail: detail ?? 'At least one active System Admin must remain.' });
    case 'self_beneficiary':
      return new ProblemException(403, 'self_beneficiary', { detail: detail ?? 'You cannot do this to your own account or rights.' });
    case 'validation_failed':
      return new ProblemException(422, 'validation_failed', {
        detail: detail ?? 'The request is not valid.',
        errors: Array.isArray(extra.errors) ? (extra.errors as FieldError[]) : [],
      });
    case 'gone':
      // 0561: a dashboard share link that expired or was revoked
      return new ProblemException(410, 'gone', { detail: detail ?? 'This link expired or was revoked.' });
    case 'conflict':
      return new ProblemException(409, 'conflict', { detail: detail ?? 'This was already done.' });
    case 'unauthenticated':
      return new ProblemException(401, 'unauthenticated', { detail: detail ?? 'Sign in to continue.' });
    default:
      return null;
  }
}

/**
 * Maps a PostgreSQL error raised by an idm_* / auth_local_* function (or a constraint) to a problem.
 * Returns null when the error is not one we know how to describe (the caller answers 500).
 */
export function mapDbError(e: unknown): ProblemException | null {
  const info = pgInfo(e);
  if (!info) return null;
  const msg = info.message;
  switch (info.sqlstate) {
    case '42501': {
      // Self-service (0044): an admin enforces two-factor; an admin-owned profile field; a step-up the database re-checks.
      if (/two_factor_enforced/.test(msg)) {
        return new ProblemException(403, 'two_factor_enforced', { detail: 'An administrator enforces two-factor on your account, so you cannot turn it off. Ask an administrator.' });
      }
      // 0130: a personal design while the admin set one design for everyone
      if (/ui_brand_locked/.test(msg)) {
        return new ProblemException(403, 'field_read_only', {
          detail: 'The administrator set one design for everyone, so you cannot choose your own.',
          errors: [{ path: '/ui_brand', code: 'brand_choice_locked', message: 'The administrator does not allow a personal design.' }],
        });
      }
      // 0241: a personal appearance while the admin set one design for everyone
      if (/ui_prefs_locked/.test(msg)) {
        return new ProblemException(403, 'field_read_only', {
          detail: 'The administrator set one design for everyone, so you cannot choose your own appearance.',
          errors: [{ path: '/ui_prefs', code: 'appearance_choice_locked', message: 'The administrator does not allow a personal appearance.' }],
        });
      }
      if (/cannot be changed on your own account/i.test(msg)) {
        return new ProblemException(403, 'field_read_only', { detail: 'This field is managed by an administrator.' });
      }
      if (/fresh step-up of this session/i.test(msg)) {
        return new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: 'password' });
      }
      // Delegation rules: only a System Admin delegates (a delegate may pass on only what the admin allowed, never wider).
      if (/can create a delegation|re-delegation needs|cannot delegate (wider|more|%)|cannot outlive the parent|only a System Admin or the delegator/i.test(msg) || /cannot delegate [^\s.:]+(?:\.[^\s.:]+)+ ?:/i.test(msg)) {
        return new ProblemException(403, 'delegate_forbidden', { detail: 'A delegate cannot delegate or revoke beyond what the System Admin allowed.' });
      }
      // Nobody changes their own rights: assigning to oneself, a profile that gives the actor rights, field rules that apply to the actor.
      if (/yourself|your own (assignments?|account|status|password|name)|own account|own status|own password|gives you rights|apply to you|role you hold/i.test(msg)) {
        return new ProblemException(403, 'self_beneficiary', { detail: 'You cannot do this to your own account or rights.' });
      }
      // "System Admin only", "no signed-in actor", "delegation covering ... required", "global scope" and so on.
      if (/you do not have View on this data/.test(msg)) {
        return new ProblemException(403, 'action_forbidden', { detail: 'You do not have View on this data.' });
      }
      return new ProblemException(403, 'action_forbidden', { detail: 'You are not allowed to do this.' });
    }
    case '23505': {
      // 0089: restoring a deleted user whose e-mail, employee ID or phone now belongs to another account
      const rb = /restore_blocked: the (e-mail|employee ID|phone)/.exec(msg);
      if (rb) {
        const field = rb[1] === 'e-mail' ? '/email' : rb[1] === 'phone' ? '/phone' : '/employee_id';
        return new ProblemException(409, 'duplicate', { detail: `The ${rb[1]} now belongs to another account, so this account cannot be restored.`, errors: [{ path: field, code: 'duplicate', message: 'Already used by another account.' }] });
      }
      const path = duplicateField(msg);
      const errors: FieldError[] = path ? [{ path, code: 'duplicate', message: path === '/code' ? 'This code is already in use.' : 'Already used by another account.' }] : [];
      return new ProblemException(409, 'duplicate', { detail: path === '/code' ? 'The code is already in use.' : 'The value is already used by another account.', errors });
    }
    case '23514': {
      if (/is assigned or referenced/i.test(msg)) {
        return new ProblemException(409, 'role_in_use', { detail: 'The role is assigned or referenced: deactivate it instead of deleting.' });
      }
      if (/System Admin must remain/i.test(msg)) {
        return new ProblemException(409, 'last_admin', { detail: 'At least one active System Admin must remain.' });
      }
      // custom-field trigger (0007): `field "code": ...`, `field "code" is required`, `unknown custom field "code" on table`
      const cf = /(?:unknown custom field|field) "([^"]+)"([^\n]*)/i.exec(msg);
      if (cf) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'A custom field value is not valid.',
          errors: [{ path: `/custom/${cf[1]}`, code: 'invalid', message: `${cf[1]}${(cf[2] ?? '').replace(/ on \w+$/, '')}`.trim() }],
        });
      }
      const path = duplicateField(msg);
      return new ProblemException(422, 'validation_failed', {
        detail: 'A value is not allowed.',
        errors: path ? [{ path, code: 'invalid', message: 'This value is not valid.' }] : [],
      });
    }
    case '23P01':
      // Q300 (migration 0066): the deferred check against overlapping assignments (same person and role, dates, a shared region and a shared top-level module)
      if (/overlaps assignment/i.test(msg)) {
        return new ProblemException(409, 'already_assigned', { detail: 'The person already holds this role for an overlapping region and module in that period.' });
      }
      return null;
    case '23503':
      return new ProblemException(409, 'invalid_transition', { detail: 'The change conflicts with related data.' });
    case '22023': {
      // Messaging doors (2110 channels, 8067 reactions) raise their state refusals as invalid_parameter_value.
      if (/the channel is archived/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The channel is archived.' });
      }
      if (/the thread is muted/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The thread is muted.' });
      }
      if (/the draft is longer than the character limit/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The draft is longer than the character limit.' });
      }
      if (/the daily question limit is reached/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The daily question limit is reached.' });
      }
      if (/the question is empty/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The question is empty.' });
      }
      if (/the answer is empty/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The answer is empty.' });
      }
      if (/an answer needs its sources/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'An answer needs its sources.' });
      }
      if (/a citation is a labelled link into the system/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A citation is a labelled link into the system.' });
      }
      if (/the channel is at its guest limit/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The channel is at its guest limit.' });
      }
      if (/this person is already in the channel/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'This person is already in the channel.' });
      }
      if (/a guest leaves through the external channel doors/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A guest leaves through the external channel doors.' });
      }
      if (/an external channel stays external|a guest mark never changes|guests belong to external channels only|a guest carries the invited email|only a guest carries an invited email|the guest email is not an email address/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: msg.trim().charAt(0).toUpperCase() + msg.trim().slice(1).replace(/^[.!?]+$/, '').replace(/([^.!?])[.!?]+$/, '$1') + '.' });
      }
      if (/a removed message cannot be pinned/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A removed message cannot be pinned.' });
      }
      if (/a removed message cannot be reacted to/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A removed message cannot be reacted to.' });
      }
      if (/a removed message cannot start a thread/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A removed message cannot start a thread.' });
      }
      if (/a system message cannot start a thread/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A system message cannot start a thread.' });
      }
      if (/a status note is 140 characters at most/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A status note is 140 characters at most.' });
      }
      if (/the clear-after time is in the past/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The clear-after time is in the past.' });
      }
      if (/the edit window has closed/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The edit window has closed.' });
      }
      if (/the delete window has closed/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The delete window has closed.' });
      }
      if (/a deleted message cannot be edited/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A deleted message cannot be edited.' });
      }
      if (/a deleted message cannot be forwarded/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A deleted message cannot be forwarded.' });
      }
      if (/presence reads at most 200 users/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'Presence reads at most 200 users.' });
      }
      if (/link previews read at most 50 messages/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'Link previews read at most 50 messages.' });
      }
      if (/the link does not belong to the message/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The link does not belong to the message.' });
      }
      if (/the url hash does not match the url/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The link hash does not match the address.' });
      }
      if (/a preview is ok, failed or refused/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'A preview is ok, failed or refused.' });
      }
      if (/unknown filter/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The filter is not valid.' });
      }
      if (/bad cursor/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The cursor is not valid.' });
      }
      if (/unknown message|not a channel/.test(msg)) {
        return new ProblemException(422, 'validation_failed', { detail: 'The message does not exist.' });
      }
      return null;
    }
    case 'P0001': {
      const wf = mapWfError(msg);
      if (wf) return wf;
      // Messages of idm_set_user_org and ann_send (migration 0011).
      if (/manager loop|manager chain too deep/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'This manager would create a loop in the reporting line.',
          errors: [{ path: '/manager_id', code: 'manager_loop', message: 'This manager would create a loop.' }],
        });
      }
      if (/manager must be an active/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'The manager must be an active user.',
          errors: [{ path: '/manager_id', code: 'inactive', message: 'The manager must be an active user.' }],
        });
      }
      if (/department must exist and be active/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'The department must exist and be active.',
          errors: [{ path: '/department_id', code: 'inactive', message: 'The department must exist and be active.' }],
        });
      }
      if (/no active recipient/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'Nobody matches this audience.',
          errors: [{ path: '/audience', code: 'no_recipients', message: 'No active user matches this audience.' }],
        });
      }
      // 0089: permanent delete of a soft-deleted user
      if (/confirmation_mismatch/i.test(msg)) {
        return new ProblemException(422, 'confirmation_mismatch', {
          detail: 'Type the employee ID or the e-mail of the account exactly to confirm.',
          errors: [{ path: '/confirm_text', code: 'confirmation_mismatch', message: 'Does not match the account.' }],
        });
      }
      if (/already purged|user is purged|user is not deleted: soft-delete/i.test(msg)) {
        return new ProblemException(409, 'invalid_transition', { detail: /soft-delete/.test(msg) ? 'Only an account that is already deleted can be deleted permanently.' : 'The account was already deleted permanently.' });
      }
      if (/already deleted|is not deleted/i.test(msg)) {
        return new ProblemException(409, 'invalid_transition', { detail: 'The user is already in that state.' });
      }
      // Self-service (0044)
      if (/two-factor is already on for this account/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'Two-factor is already on for your account.' });
      if (/two-factor is not on for your account/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'Two-factor is not on for your account.' });
      if (/two-factor is off for this user: turn it on first/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'Two-factor is off for this user: turn it on first.' });
      if (/an email change is already pending/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'An email change is already waiting for approval. Cancel it first.' });
      if (/this email change is not pending/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'This email change is no longer waiting for a decision.' });
      // P8 (0058): phone change requests and the verified email address
      if (/email_not_verified/i.test(msg)) {
        return new ProblemException(409, 'email_not_verified', {
          detail: 'The new address is not confirmed yet. The user enters the code mailed to it, or you record the identity check you made.',
          errors: [{ path: '/identity_check', code: 'required', message: 'Record how you confirmed that the address belongs to the user.' }],
        });
      }
      if (/this email change is already verified/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'The new address is already confirmed.' });
      if (/identity_check: /i.test(msg)) return problems.validation([{ path: '/identity_check', code: 'invalid', message: '3 to 1000 characters.' }]);
      if (/a phone change is already pending/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'A phone change is already waiting for approval. Cancel it first.' });
      if (/this phone change is not pending/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'This phone change is no longer waiting for a decision.' });
      if (/new_phone: already used or requested/i.test(msg)) {
        return new ProblemException(409, 'duplicate', { detail: 'This phone is already used or requested by another account.', errors: [{ path: '/new_phone', code: 'duplicate', message: 'Already used or requested by another account.' }] });
      }
      if (/new_phone: /i.test(msg)) {
        const same = /already your phone/i.test(msg);
        return problems.validation([{ path: '/new_phone', code: same ? 'same_as_current' : 'invalid', message: same ? 'This is already your phone.' : 'Use the E.164 form, for example +218912345678.' }],
          same ? 'This is already your phone.' : 'The phone is not valid.');
      }
      if (/email: already used by another account/i.test(msg)) {
        return new ProblemException(409, 'duplicate', { detail: 'This email is already used or requested by another account.', errors: [{ path: '/new_email', code: 'duplicate', message: 'Already used or requested by another account.' }] });
      }
      if (/phone: already used by another account/i.test(msg)) {
        return new ProblemException(409, 'duplicate', { detail: 'This phone is already used by another account.', errors: [{ path: '/phone', code: 'duplicate', message: 'Already used by another account.' }] });
      }
      if (/(^email: )|(\bemail: )/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: /already your email/i.test(msg) ? 'This is already your email.' : 'The email is not valid.',
          errors: [{ path: '/new_email', code: /already your email/i.test(msg) ? 'same_as_current' : 'invalid', message: /already your email/i.test(msg) ? 'This is already your email.' : 'Not a valid email address.' }],
        });
      }
      if (/profile: /i.test(msg)) {
        const field = /profile: (display_name|phone|locale|theme|ui_brand|ui_prefs)/.exec(msg)?.[1];
        return new ProblemException(422, 'validation_failed', { detail: 'A profile value is not valid.', errors: field ? [{ path: `/${field}`, code: 'invalid' }] : [] });
      }
      if (/two-factor is not on for this user/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'Two-factor is not on for this user: there is nothing to reset.' });
      if (/no enrolment code can be issued/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'This user is not waiting for enrolment, so there is no enrolment code to issue. Turn two-factor on, or reset it.' });
      if (/two-factor needs a local account/i.test(msg)) {
        return new ProblemException(422, 'validation_failed', {
          detail: 'Two-factor needs a local account with sign-in on.',
          errors: [{ path: '/user_id', code: 'no_local_account', message: 'This user has no local sign-in.' }],
        });
      }
      if (/this invitation is not pending/i.test(msg)) return new ProblemException(409, 'invalid_transition', { detail: 'This invitation is not pending any more.' });
      if (/(^(assignments|groups): )|(the manager must be an active user)/i.test(msg.trim())) return problems.validation([{ path: '/' + (msg.trim().split(':')[0] ?? ''), code: 'invalid', message: msg.trim().replace(/^[a-z_]+: /, '').split('\n')[0] }]);
      if (/not found/i.test(msg)) return new ProblemException(404, 'not_found', { detail: 'The resource does not exist.' });
      if (/at least one active System Admin/i.test(msg)) return new ProblemException(409, 'last_admin', { detail: 'At least one active System Admin must remain.' });
      return new ProblemException(422, 'validation_failed', { detail: 'The request is not valid.' });
    }
    case '22P02': // invalid text representation (for example a bad uuid)
    case '22001': // value too long
    case '22007': // invalid datetime format (for example 2026-02-31)
    case '22008': // datetime field overflow
      return new ProblemException(422, 'validation_failed', { detail: 'A value has the wrong format.' });
    case '23502': // not-null violation: a required field never arrived
      return new ProblemException(422, 'validation_failed', { detail: 'A required value is missing.' });
    default:
      return null;
  }
}
