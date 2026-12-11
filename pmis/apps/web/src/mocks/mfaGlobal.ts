/** 0.15.9633 (audit gap P10, Q621; migration 9633): the global MFA switch, in memory, off by default. */
export const mfaGlobal: {
  enabled: boolean; is_set: boolean; exemptions_in_force: number;
  version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  audit_trail: { at: string; actor: { id: string; display_name: string; employee_id: string | null } | null; before: { require_mfa: boolean } | null; after: { require_mfa: boolean } | null; reason: string | null }[];
} = { enabled: false, is_set: false, exemptions_in_force: 0, version: 1, updated_at: null, updated_by: null, audit_trail: [] };
