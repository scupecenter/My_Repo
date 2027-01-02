/**
 * Wiki shapes shared by the API service and the web client (one owner,
 * jscpd wave 3). Pure types only: no framework or database imports, so
 * the web typecheck never pulls the service in.
 */
export type VerificationState = 'verified' | 'due_soon' | 'overdue' | 'unverified';

export interface WikiSiteRef { id: string; site_code: string; name: string }
export interface WikiHistoryRow {
  version: number; title: string;
  changed_by: { id: string; display_name: string; employee_id: string | null } | null;
  changed_at: string;
}

export interface WikiPageDto {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: unknown; body_text: string;
  owner: { id: string; display_name: string } | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  verification_state: VerificationState; due_at: string;
  version: number; created_by: string | null; created_at: string; updated_at: string;
  sites: WikiSiteRef[];
  history?: WikiHistoryRow[];
}
