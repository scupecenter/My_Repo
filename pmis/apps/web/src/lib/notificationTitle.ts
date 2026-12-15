/** Inbox titles in the user's language (visual review 2026-11-27, item 1). The server stores the title in English; the display maps the known
 * titles (and the few with a code or name in them) to i18n keys under `inbox.*`, and shows anything else exactly as stored (it is data). English
 * shows the stored text as is. */
import type { TFunction } from 'i18next';

const EXACT: Record<string, string> = {
  "Report quality alert": "t_report_quality_alert",
  "A new site was approved": "t_a_new_site_was_approved",
  "A report source turned critical": "t_a_report_source_turned_critical",
  "A report certification is expiring soon": "t_a_report_certification_is_expiring_soon",
  "Your structure proposal was rejected": "t_your_structure_proposal_was_rejected",
  "Your structure proposal was applied": "t_your_structure_proposal_was_applied",
  "A structure proposal waits for review": "t_a_structure_proposal_waits_for_review",
  "Approval reminder": "t_approval_reminder",
  "Approval escalated": "t_approval_escalated",
  "Task idle": "t_task_idle",
  "Due date": "t_due_date",
  "Overdue": "t_overdue",
  "Overdue escalation": "t_overdue_escalation",
  "Ethics escalation: ": "t_ethics_escalation",
  "Test notification": "t_test_notification",
  "Level has no holder": "t_level_has_no_holder",
  "No holder for a task level": "t_no_holder_for_a_task_level",
  "No holder for a register level": "t_no_holder_for_a_register_level",
  "No holder for a snag level": "t_no_holder_for_a_snag_level",
  "No holder for a permit draft": "t_no_holder_for_a_permit_draft",
  "You were mentioned": "t_you_were_mentioned",
  "Reply to your comment": "t_reply_to_your_comment",
  "A task is ready to start": "t_a_task_is_ready_to_start",
  "A followed site changed": "t_a_followed_site_changed",
  "A followed record changed": "t_a_followed_record_changed",
  "A snag waits for photos of the fix": "t_a_snag_waits_for_photos_of_the_fix",
  "Photos of a snag fix wait for your approval": "t_photos_of_a_snag_fix_wait_for_your_approval",
  "A snag you fixed was approved and closed": "t_a_snag_you_fixed_was_approved_and_closed",
  "A snag fix was returned to you": "t_a_snag_fix_was_returned_to_you",
  "A snag fix was returned": "t_a_snag_fix_was_returned",
  "A register record waits for you": "t_a_register_record_waits_for_you",
  "A register record was returned to you": "t_a_register_record_was_returned_to_you",
  "A register record was returned": "t_a_register_record_was_returned",
  "Approval path changed to two levels": "t_approval_path_changed_to_two_levels",
  "A task is waiting for your approval (L2)": "t_a_task_is_waiting_for_your_approval_l2",
  "A record is waiting for your approval (L2)": "t_a_record_is_waiting_for_your_approval_l2",
  "Procurement approved: HLC execution data can be entered": "t_procurement_approved_hlc_execution_data_can_be_entered",
  "A task was returned to you": "t_a_task_was_returned_to_you",
  "A task was returned": "t_a_task_was_returned",
  "Review the type of a contractor": "t_review_the_type_of_a_contractor",
  "A task was reassigned to you": "t_a_task_was_reassigned_to_you",
  "WBS node assigned to you": "t_wbs_node_assigned",
  "WBS responsibility assigned to you": "t_wbs_responsibility_assigned",
  "Control account assigned to you": "t_control_account_assigned",
  "WBS structure assigned to you": "t_wbs_structure_assigned",
  "A task of yours was reassigned": "t_a_task_of_yours_was_reassigned",
  "Set an L2 holder: a converted task is held": "t_set_an_l2_holder_a_converted_task_is_held",
  "Set an L2 holder: a converted record is held": "t_set_an_l2_holder_a_converted_record_is_held",
  "A permit draft was moved to you": "t_a_permit_draft_was_moved_to_you",
  "Your permit draft was moved": "t_your_permit_draft_was_moved",
  "A new site waits for approval": "t_a_new_site_waits_for_approval",
  "A new site was returned to you": "t_a_new_site_was_returned_to_you",
  "A project data reset waits for your approval": "t_a_project_data_reset_waits_for_your_approval",
  "The project data reset can run soon": "t_the_project_data_reset_can_run_soon",
  "The project data reset is waiting before it can run": "t_the_project_data_reset_is_waiting_before_it_can_run",
  "A running order no longer matches its team or contract": "t_a_running_order_no_longer_matches_its_team_or_contract",
  "An email could not be delivered": "t_an_email_could_not_be_delivered",
  "Assignment requested": "t_assignment_requested",
  "Access requested": "t_access_requested",
  "Access granted": "t_access_granted",
  "Access request declined": "t_access_request_declined",
  "Confirm a tentative holiday": "t_confirm_a_tentative_holiday",
  "Email change to approve": "t_email_change_to_approve",
  "Phone change to approve": "t_phone_change_to_approve",
  "Notification policy: a protected setting changed": "t_notification_policy_a_protected_setting_changed",
  "Tomorrow Plan is empty": "t_tomorrow_plan_is_empty",
  "You are exempt from the GSDN Workspace MFA requirement": "t_you_are_exempt_from_the_gsdn_workspace_mfa_requirement",
  "Your MFA exemption was revoked": "t_your_mfa_exemption_was_revoked",
  "New-device code not sent": "t_new_device_code_not_sent",
  "Your upload was approved by a System Admin": "t_your_upload_was_approved_by_a_system_admin",
  "Your upload was reverted": "t_your_upload_was_reverted",
  "Rows of your upload were returned": "t_rows_of_your_upload_were_returned",
  "Rows of your upload were decided": "t_rows_of_your_upload_were_decided",
  "Your email change was approved": "t_your_email_change_was_approved",
  "Your email change was rejected": "t_your_email_change_was_rejected",
  "Your phone change was approved": "t_your_phone_change_was_approved",
  "Your phone change was rejected": "t_your_phone_change_was_rejected",
  "A team safety certificate has expired": "t_a_team_safety_certificate_has_expired",
  "A team safety certificate expires soon": "t_a_team_safety_certificate_expires_soon",
  "Holiday dates are tentative": "t_holiday_dates_are_tentative",
  "You are assigned to a field visit: the work is in progress": "t_you_are_assigned_to_a_field_visit_the_work_is_in_progress",
  "The vehicle for the field trip is issued": "t_the_vehicle_for_the_field_trip_is_issued",
  "The field advance is issued: go collect it": "t_the_field_advance_is_issued_go_collect_it",
  "Your assignment letter is issued: open it and see the copy": "t_your_assignment_letter_is_issued_open_it_and_see_the_copy",
  "The assignment letter of the field trip is issued": "t_the_assignment_letter_of_the_field_trip_is_issued",
  "A company document has expired": "t_a_company_document_has_expired",
  "A company document expires soon": "t_a_company_document_expires_soon",
  "New photo on a followed site": "t_new_photo_on_a_followed_site",
  "Your photo export is ready": "t_your_photo_export_is_ready",
  "Proposed update from a linked record": "t_proposed_update_from_a_linked_record",
  "Your proofing pin was approved": "t_your_proofing_pin_was_approved",
  "Your proofing pin was rejected": "t_your_proofing_pin_was_rejected",
  "Changes were requested on your proofing pin": "t_changes_were_requested_on_your_proofing_pin",
  "Allocation committed": "t_allocation_committed",
  "Allocation released": "t_allocation_released",
  "Allocation cancelled": "t_allocation_cancelled",
  "Allocation resolved": "t_allocation_resolved",
  "External channel": "t_external_channel"
};

const PATTERNS: [RegExp, string][] = [
  [/^Initiation AI draft (.+)$/, 'p_initiation_ai_draft'],
  [/^SLA escalation: (.+)$/, 'p_sla_escalation'],
  [/^Marketplace: (.+)$/, 'p_marketplace'],
  [/^Escalated: (.+)$/, 'p_escalation_notice'],
  [/^While you were away: (.+)$/, 'p_quiet_summary'],
  [/^Reminder: (.+)$/, 'p_reminder'],
  [/^Photos below the minimum at (.+)$/, 'p_photos_below_min'],
  [/^A site moved to your region: (.+)$/, 'p_site_moved_region'],
  [/^Absence recorded: (.+)$/, 'p_absence_recorded'],
  [/^Module without permissions: (.+)$/, 'p_module_no_grants'],
  [/^Weekly summary, week of (.+)$/, 'p_weekly_summary'],
  [/^Daily digest for (.+)$/, 'p_daily_digest'],
  [/^(.+) waits for your approval$/, 'p_waits_approval'],
  [/^(.+) was returned with a note$/, 'p_returned_note'],
  [/^(.+): nobody can act on the (.+) level\.$/, 'p_nobody_level'],
  [/^A field trip request needs attention: (.+)$/, 'p_field_trip_needs_attention'],
  [/^Demand (.+)$/, 'p_demand_assignment'],
  [/^Updated: (.+)$/, 'p_meeting_updated'],
  [/^Cancelled: (.+)$/, 'p_meeting_cancelled'],
  [/^Ethics escalation: (.+)$/, 'p_ethics_escalation'],
  [/^Initiation AI draft (.+)$/, 'p_initiation_ai_draft'],
];

export function notificationTitle(title: string, lang: string, t: TFunction): string {
  if (lang.startsWith('en')) return title;
  const key = EXACT[title];
  if (key) return t(`inbox.${key}`);
  for (const [re, k] of PATTERNS) {
    const m = re.exec(title);
    if (m) return t(`inbox.${k}`, { x: m[1], y: m[2] ?? '' });
  }
  return title;
}

/** True when a literal the server writes (whole title, or the fixed part of a title with a code or name after it) has a mapping. Used by the CI guard. */
export function isMappedTitleLiteral(lit: string): boolean {
  const l = lit.trim();
  if (EXACT[l]) return true;
  return PATTERNS.some(([re]) => re.test(`${l} x`) || re.test(`${l}x`) || re.test(l));
}
