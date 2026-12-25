/**
 * Contract lifecycle shapes shared by the API service and the web client
 * (one owner, jscpd wave 3). Pure types only: no framework, database or
 * validation imports, so the web typecheck never pulls the service in.
 */
export type ContractState = 'draft' | 'awarded' | 'active' | 'suspended' | 'expired' | 'renewal_pending' | 'closed' | 'terminated';

export interface ContractListItem {
  id: string; contract_ref: string; title_en: string; title_ar: string | null; project_label: string | null;
  site_id: string | null; site_code: string | null; site_name: string | null;
  contractor_record_id: string | null; contractor_name: string | null;
  contract_value: number; currency: string; advance_amount: number;
  start_date: string | null; end_date: string | null; state: ContractState; version: number;
  current_amendment_no: number; renewal_due_date: string | null; auto_renewal: boolean;
  days_to_expiry: number | null; days_to_renewal: number | null;
  created_at: string; updated_at: string;
  // 999726 (O&M 7/8): contract_role, CAPEX/OPEX, retention, FAC, bond,
  // final account and the O&M handover link.
  contract_role: string; cost_class: string | null; retention_pct: number | null;
  fac_ref: string | null; fac_date: string | null; bond_kind: string | null;
  bond_amount: number | null; bond_expiry_date: string | null; bond_released_date: string | null;
  final_account_amount: number | null; final_account_date: string | null; om_contract_id: string | null;
  origin_project_id: string | null; om_recommendation_ref: string | null;
  om_recommendation_date: string | null; delivery_financial_approved_at: string | null;
  delivery_financial_approved_by: string | null; contractor_access_withdrawn_at: string | null;
  contractor_access_withdrawn_by: string | null;
}
