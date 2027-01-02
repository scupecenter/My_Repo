import { HttpException } from '@nestjs/common';

/** Base of every problem `type` URI; the problem filter and the 405 middleware share it. */
export const PROBLEM_BASE = 'https://pmis.aljeel.internal/problems/';

/** Error codes of contracts/openapi.yaml (ErrorCode). */
export type ErrorCode =
  | 'validation_failed' | 'unauthenticated' | 'mfa_required' | 'step_up_required' | 'pending_assignment'
  | 'module_forbidden' | 'license_module_not_licensed' | 'action_forbidden' | 'field_read_only' | 'not_eligible_holder' | 'self_beneficiary'
  | 'delegate_forbidden' | 'guest_read_only' | 'external_forbidden' | 'last_admin' | 'not_found' | 'method_not_allowed' | 'already_claimed' | 'already_assigned'
  | 'invalid_transition' | 'note_required' | 'role_in_use' | 'precondition_failed' | 'precondition_required' | 'duplicate' | 'rate_limited'
  | 'module_forbidden' | 'action_forbidden' | 'field_read_only' | 'not_eligible_holder' | 'self_beneficiary'
  | 'delegate_forbidden' | 'guest_read_only' | 'last_admin' | 'not_found' | 'already_claimed' | 'already_assigned'
  | 'invalid_transition' | 'note_required' | 'role_in_use' | 'precondition_failed' | 'precondition_required' | 'duplicate' | 'duplicate_active_site' | 'rate_limited'
  | 'account_locked' | 'invalid_credentials' | 'invalid_code' | 'invalid_enrol_code' | 'enrol_code_expired' | 'password_change_required' | 'weak_password' | 'internal_error'
  | 'mandatory_slots_missing' | 'mandatory_fields_missing' | 'open_snags' | 'empty_cell' | 'insufficient_stock' | 'item_in_use' | 'template_rejected'
  | 'file_too_large' | 'file_rejected' | 'malware_scan_unavailable' | 'export_expired' | 'team_scope_mismatch' | 'two_factor_enforced'
  | 'legal_hold' | 'restricted_document'
  | 'scope_scenario_conflict' | 'override_not_revertible' | 'week_locked' | 'timer_running' | 'timer_not_running'
  | 'unknown_module'
  | 'gone' | 'conflict'
  | 'too_many_rows' | 'integrity_too_large' | 'mail_not_configured'
  | 'self_approval_forbidden' | 'document_rule_pending' | 'file_pending_scan' | 'procurement_pending' | 'permit_missing'
  | 'list_not_configured' | 'confirmation_mismatch'
  | 'email_not_verified' | 'email_in_disabled' | 'email_in_unauthorized' | 'email_in_sender_blocked' | 'email_in_auth_failed'
  | 'batch_processing' | 'vehicle_already_reserved' | 'upload_processing'
  | 'column_in_use' | 'input_already_mapped' | 'field_already_mapped'
  | 'system_field' | 'conversion_blocked' | 'conversion_unconfirmed' | 'section_not_empty'
  | 'list_parent_mismatch' | 'plan_locked' | 'freeze_active' | 'workflow_invalid' | 'master_impact_unconfirmed' | 'stale_preview' | 'invitation_invalid' | 'register_locked'
  // 0146 (0.15.62): the project data reset in Settings
  | 'single_admin' | 'backup_missing' | 'request_expired' | 'reset_running' | 'plan_incomplete' | 'storage_not_supported' | 'quarantine_unavailable' | 'maintenance'
  // 0904 (N-108, block part): sign-ins paused by the explicit switch
  | 'sign_in_paused'
  // 10860: an expired trial that is read-only or blocks sign-in
  | 'trial_read_only' | 'trial_expired'
  // 0396 (0.15.292): the Media gallery thumbnails
  | 'thumbnail_unsupported' | 'thumbnails_unavailable'
  // 0371 (0.15.266): the archive before a project data reset
  | 'archive_required' | 'archive_expired' | 'cooloff_active'
  // 2200 (0.15.75): the Mail section switch
  | 'mail_off'
  | 'ask_model_unavailable' | 'service_unavailable'
  // 12730: a contractors/vendors account called a route outside its portal workspace
  | 'portal_only';

export interface FieldError {
  path: string;
  code: string;
  message?: string;
}

const TITLES: Record<string, string> = {
  validation_failed: 'Validation failed',
  unauthenticated: 'Not signed in',
  step_up_required: 'Re-authentication required',
  mfa_required: 'Two-factor sign-in required',
  pending_assignment: 'Account is waiting for an assignment',
  module_forbidden: 'Module not available',
  license_module_not_licensed: 'Module not in the signed license',
  action_forbidden: 'Action not allowed',
  self_beneficiary: 'You cannot do this to your own account',
  delegate_forbidden: 'Not allowed for a delegate',
  guest_read_only: 'A guest account can only view',
  external_forbidden: 'An external gateway account may only use its assigned tasks and orders',
  portal_only: 'A contractors/vendors account can only use its portal workspace',
  last_admin: 'At least one active System Admin must remain',
  not_found: 'Not found',
  method_not_allowed: 'Method not allowed',
  already_assigned: 'Already assigned',
  note_required: 'A note is required',
  not_eligible_holder: 'You do not hold this level',
  already_claimed: 'Already claimed',
  invalid_transition: 'This is not possible in the current state',
  mandatory_slots_missing: 'Mandatory document slots are missing',
  mandatory_fields_missing: 'Mandatory fields are missing',
  open_snags: 'Open snags block this approval',
  scope_scenario_conflict: 'The scenario and the scope flags disagree',
  override_not_revertible: 'This override can no longer be reverted',
  week_locked: 'This week is submitted and locked.',
  timer_running: 'A timer is already running',
  timer_not_running: 'No timer is running',
  self_approval_forbidden: 'You may not approve this yourself',
  document_rule_pending: 'A document rule cannot be decided yet',
  procurement_pending: 'Procurement at this site is not approved yet',
  permit_missing: 'The site has no registered access permit or permit request yet',
  file_pending_scan: 'The file waits for the virus scan',
  list_not_configured: 'A critical list has no value yet',
  confirmation_mismatch: 'The typed confirmation does not match',
  vehicle_already_reserved: 'The vehicle is already reserved for overlapping dates',
  empty_cell: 'A level in use has no holder',
  role_in_use: 'The role is in use',
  precondition_failed: 'The resource changed',
  precondition_required: 'If-Match header required',
  duplicate: 'Already exists',
  rate_limited: 'Too many requests',
  account_locked: 'Account locked',
  invalid_credentials: 'Invalid credentials',
  invalid_code: 'Invalid code',
  invalid_enrol_code: 'Invalid enrolment code',
  enrol_code_expired: 'Enrolment code expired',
  password_change_required: 'Password change required',
  weak_password: 'Password does not meet the policy',
  invitation_invalid: 'This invitation link does not work',
  register_locked: 'This register entry is locked',
  internal_error: 'Internal error',
  template_rejected: 'The file is not an approved template',
  file_too_large: 'The file is too large',
  file_rejected: 'The file is not accepted',
  export_expired: 'The export has expired',
  legal_hold: 'Under a legal hold',
  restricted_document: 'Restricted document',
  team_scope_mismatch: 'The team does not match the order scope',
  two_factor_enforced: 'Two-factor is enforced by an administrator',
  field_read_only: 'This field is managed by an administrator',
  too_many_rows: 'Too many rows for one file',
  integrity_too_large: 'The check is too large for one request',
  mail_not_configured: 'Mail is not configured',
  email_in_disabled: 'Inbound mail is disabled',
  email_in_unauthorized: 'Inbound mail not authorized',
  email_in_sender_blocked: 'Sender not allowed',
  email_in_auth_failed: 'Sender authentication failed',
  email_not_verified: 'The new email address is not confirmed',
  batch_processing: 'The batch is being processed',
  upload_processing: 'The file is being checked',
  list_parent_mismatch: 'The value does not belong to the parent value',
  freeze_active: 'Structural changes are frozen',
  workflow_invalid: 'The workflow version cannot be published',
  master_impact_unconfirmed: 'Confirm the Master impact to continue',
  stale_preview: 'The preview is out of date',
  system_field: 'Protected column',
  column_in_use: 'The column holds values',
  input_already_mapped: 'The task input already fills a column',
  field_already_mapped: 'The site field already fills a column',
  conversion_blocked: 'Some values cannot be converted',
  conversion_unconfirmed: 'Confirm the conversion',
  section_not_empty: 'The section is not empty',
  single_admin: 'A second System Admin is needed',
  backup_missing: 'No recent successful database backup',
  request_expired: 'The request expired',
  reset_running: 'A reset is running',
  plan_incomplete: 'The reset plan does not cover every table',
  archive_required: 'The archive of this reset is not ready',
  archive_expired: 'The archive is no longer kept',
  cooloff_active: 'The waiting period is not over',
  storage_not_supported: 'The document store is not supported here',
  quarantine_unavailable: 'The quarantine directory cannot be made',
  maintenance: 'A project data reset is running',
  mail_off: 'The Mail section is off',
  sign_in_paused: 'Sign-ins are paused',
  trial_read_only: 'The trial period has ended (read only)',
  trial_expired: 'The trial period has ended',
  service_unavailable: 'Service unavailable',
};

export const problemTitle = (code: string): string => TITLES[code] ?? code;

export interface ProblemOptions {
  detail?: string;
  errors?: FieldError[];
  step_up_method?: 'password' | 'password_totp' | 'm365' | 'totp';
  /** Extra members of the problem body (for example `missing`, `claimed_by`). */
  extra?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** Commit the request transaction before the error is sent (failed-password counters must persist). */
  commit?: boolean;
}

/** An RFC 9457 problem. The exception filter turns it into application/problem+json. */
export class ProblemException extends HttpException {
  readonly code: ErrorCode;
  readonly opts: ProblemOptions;

  constructor(status: number, code: ErrorCode, opts: ProblemOptions = {}) {
    super({ code }, status);
    this.code = code;
    this.opts = opts;
  }

  get commit(): boolean {
    return this.opts.commit === true;
  }
}

export const problems = {
  unauthenticated: (detail = 'Sign in to continue.') => new ProblemException(401, 'unauthenticated', { detail }),
  invalidCredentials: (commit = false) =>
    new ProblemException(401, 'invalid_credentials', { detail: 'The identifier or the password is not correct.', commit }),
  forbidden: (code: ErrorCode = 'action_forbidden', detail?: string) => new ProblemException(403, code, { detail }),
  notFound: (detail = 'The resource does not exist or is not visible to you.') => new ProblemException(404, 'not_found', { detail }),
  validation: (errors: FieldError[], detail = 'The request is not valid.') => new ProblemException(422, 'validation_failed', { errors, detail }),
  badRequest: (detail: string) => new ProblemException(400, 'validation_failed', { detail }),
  /** 0143 (ADR 0002 item 3): require_mfa is on, the account has no second factor and no MFA exemption is in force. */
  mfaRequired: () => new ProblemException(401, 'mfa_required', {
    detail: 'Workspace requires two-factor sign-in for your account. Ask an administrator to turn two-factor on for you.',
  }),
  rateLimited: (retryAfterSeconds: number) =>
    new ProblemException(429, 'rate_limited', { detail: 'Too many attempts. Try again later.', headers: { 'Retry-After': String(retryAfterSeconds) } }),
};

