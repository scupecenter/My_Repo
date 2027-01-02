import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/**
 * Settings > Security > File protection (migration 12241, file protection items 6-7):
 * GET/PUT /settings/file-protection (`admin.settings` view/edit, reason, If-Match, audited).
 * The field list below mirrors public.file_protection_key_spec() and the defaults mirror
 * public.file_protection_defaults() in that migration, so the screen, the mock and the
 * database door agree on every key, range and enum. The database validates again on save.
 */
export interface SanitizeSettings {
  strip_image_metadata: boolean;
  image_reencode: boolean;
  image_quality: number;
  image_max_pixels: number;
  keep_icc_profile: boolean;
  heic_policy: "scrub_gps" | "reject" | "keep";
  pdf_cdr: boolean;
  pdf_remove_external_links: boolean;
  pdf_object_stream_policy: "reject_if_dangerous" | "reject_all" | "allow";
  ooxml_cdr: boolean;
  ooxml_remove_external_rels: boolean;
  ooxml_remove_doc_props: boolean;
  svg_strip_metadata: boolean;
  worker_isolation: boolean;
  worker_timeout_ms: number;
  worker_memory_mb: number;
  max_concurrent: number;
  max_input_mb: number;
  zip_max_entries: number;
  zip_max_uncompressed_mb: number;
  zip_max_ratio: number;
  on_sanitize_failure: "reject" | "keep_original";
  keep_geo_in_db: boolean;
}

export interface QuarantineSettings {
  inbound_encrypt_at_rest: boolean;
  inbound_scan_on_receive: boolean;
  inbound_scan_failure: "hold_unscanned" | "reject";
  quarantine_retention_days: number;
  quarantine_key_rotation_days: number;
  identity_scan_required: boolean;
  identity_strip_metadata: boolean;
  marketplace_require_package_scan: boolean;
  marketplace_max_package_mb: number;
  marketplace_scan_failure: "scan_pending" | "scan_fail";
}

export interface FileProtectionSettings {
  sanitize: SanitizeSettings;
  quarantine: QuarantineSettings;
  version: number;
}

export type FileProtectionSection = "sanitize" | "quarantine";

export interface FileProtectionField {
  section: FileProtectionSection;
  key: keyof SanitizeSettings | keyof QuarantineSettings;
  kind: "boolean" | "integer" | "enum";
  min?: number;
  max?: number;
  values?: readonly string[];
}

const bool = (section: FileProtectionSection, key: FileProtectionField["key"]): FileProtectionField => ({ section, key, kind: "boolean" });
const int = (section: FileProtectionSection, key: FileProtectionField["key"], min: number, max: number): FileProtectionField => ({ section, key, kind: "integer", min, max });
const en = (section: FileProtectionSection, key: FileProtectionField["key"], values: readonly string[]): FileProtectionField => ({ section, key, kind: "enum", values });

/** Every key of migration 12241, in the order of file_protection_key_spec(). */
export const FILE_PROTECTION_FIELDS: readonly FileProtectionField[] = [
  bool("sanitize", "strip_image_metadata"),
  bool("sanitize", "image_reencode"),
  int("sanitize", "image_quality", 40, 100),
  int("sanitize", "image_max_pixels", 1_000_000, 400_000_000),
  bool("sanitize", "keep_icc_profile"),
  en("sanitize", "heic_policy", ["scrub_gps", "reject", "keep"]),
  bool("sanitize", "pdf_cdr"),
  bool("sanitize", "pdf_remove_external_links"),
  en("sanitize", "pdf_object_stream_policy", ["reject_if_dangerous", "reject_all", "allow"]),
  bool("sanitize", "ooxml_cdr"),
  bool("sanitize", "ooxml_remove_external_rels"),
  bool("sanitize", "ooxml_remove_doc_props"),
  bool("sanitize", "svg_strip_metadata"),
  bool("sanitize", "worker_isolation"),
  int("sanitize", "worker_timeout_ms", 1_000, 300_000),
  int("sanitize", "worker_memory_mb", 64, 4_096),
  int("sanitize", "max_concurrent", 1, 16),
  int("sanitize", "max_input_mb", 1, 2_048),
  int("sanitize", "zip_max_entries", 10, 100_000),
  int("sanitize", "zip_max_uncompressed_mb", 1, 8_192),
  int("sanitize", "zip_max_ratio", 2, 10_000),
  en("sanitize", "on_sanitize_failure", ["reject", "keep_original"]),
  bool("sanitize", "keep_geo_in_db"),
  bool("quarantine", "inbound_encrypt_at_rest"),
  bool("quarantine", "inbound_scan_on_receive"),
  en("quarantine", "inbound_scan_failure", ["hold_unscanned", "reject"]),
  int("quarantine", "quarantine_retention_days", 1, 3_650),
  int("quarantine", "quarantine_key_rotation_days", 30, 3_650),
  bool("quarantine", "identity_scan_required"),
  bool("quarantine", "identity_strip_metadata"),
  bool("quarantine", "marketplace_require_package_scan"),
  int("quarantine", "marketplace_max_package_mb", 1, 4_096),
  en("quarantine", "marketplace_scan_failure", ["scan_pending", "scan_fail"]),
];

/** The safest defaults of migration 12241: protection is on before the door is ever opened. */
export const FILE_PROTECTION_DEFAULTS: { sanitize: SanitizeSettings; quarantine: QuarantineSettings } = {
  sanitize: {
    strip_image_metadata: true, image_reencode: true, image_quality: 90, image_max_pixels: 100_000_000,
    keep_icc_profile: false, heic_policy: "scrub_gps", pdf_cdr: true, pdf_remove_external_links: true,
    pdf_object_stream_policy: "reject_if_dangerous", ooxml_cdr: true, ooxml_remove_external_rels: true,
    ooxml_remove_doc_props: true, svg_strip_metadata: true, worker_isolation: true, worker_timeout_ms: 30_000,
    worker_memory_mb: 512, max_concurrent: 2, max_input_mb: 256, zip_max_entries: 5_000,
    zip_max_uncompressed_mb: 512, zip_max_ratio: 100, on_sanitize_failure: "reject", keep_geo_in_db: true,
  },
  quarantine: {
    inbound_encrypt_at_rest: true, inbound_scan_on_receive: true, inbound_scan_failure: "hold_unscanned",
    quarantine_retention_days: 30, quarantine_key_rotation_days: 365, identity_scan_required: true,
    identity_strip_metadata: true, marketplace_require_package_scan: true, marketplace_max_package_mb: 512,
    marketplace_scan_failure: "scan_pending",
  },
};

export const useFileProtection = () =>
  useQuery({ queryKey: ["fileProtection"], retry: false, queryFn: () => api.get<FileProtectionSettings>("/settings/file-protection") });

export function useSaveFileProtection() {
  const qc = useQueryClient();
  return useMutation<FileProtectionSettings, ApiError, { version: number; body: { reason: string; sanitize: SanitizeSettings; quarantine: QuarantineSettings } }>({
    mutationFn: ({ version, body }) => api.put("/settings/file-protection", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["fileProtection"] }); },
  });
}
