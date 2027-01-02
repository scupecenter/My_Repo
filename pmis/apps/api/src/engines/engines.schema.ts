import { z } from 'zod';

/**
 * Engine package H (migrations 9930-9934): request shapes of the five engines.
 * The same definitions live in the contract registry (contract_schemas) and in the shared
 * package pmis/packages/contracts, so API, web, mobile and Connect validate identically.
 */
const reasonSchema = z.string().trim().min(3).max(1000);
const keySchema = z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,119}$/);
const labelSchema = z.string().trim().min(1).max(200);

export const corpusRegisterSchema = z
  .object({
    key: keySchema,
    label_en: labelSchema,
    label_ar: labelSchema,
    module: keySchema,
    scope_kind: z.enum(['global', 'list', 'chat', 'settings', 'mobile']),
    owner_package: z.string().trim().min(1).max(80).optional(),
    weight: z.number().int().min(0).max(1000).optional(),
    enabled: z.boolean().optional(),
    reason: reasonSchema,
  })
  .strict();

export const searchIndexUpsertSchema = z
  .object({
    corpus_key: keySchema,
    entity_id: z.string().min(1).max(200),
    title: z.string().trim().min(1).max(500),
    subtitle: z.string().max(500).nullable().optional(),
    href: z.string().min(1).max(500),
    region_id: z.number().int().nullable().optional(),
    body: z.string().max(20000).optional(),
  })
  .strict();

export const searchIndexRemoveSchema = z
  .object({ corpus_key: keySchema, entity_id: z.string().min(1).max(200) })
  .strict();

export const scoreProfileSaveSchema = z
  .object({
    profile: z
      .object({
        key: keySchema,
        label_en: labelSchema,
        label_ar: labelSchema,
        module: keySchema,
        bands: z
          .array(
            z
              .object({
                min: z.number().min(0).max(100),
                band: z.string().min(1).max(40),
                rag: z.enum(['green', 'amber', 'red', 'grey']),
              })
              .strict(),
          )
          .min(1)
          .max(20)
          .optional(),
        enabled: z.boolean().optional(),
        factors: z
          .array(
            z
              .object({
                code: keySchema,
                label_en: labelSchema,
                label_ar: labelSchema,
                measure_key: keySchema,
                weight: z.number().positive().max(1000),
                good: z.number(),
                bad: z.number(),
                min_sample: z.number().int().min(0).optional(),
                enabled: z.boolean().optional(),
              })
              .strict()
              .refine((f) => f.good !== f.bad, { message: 'good and bad must differ.' }),
          )
          .max(100)
          .optional(),
      })
      .strict(),
    reason: reasonSchema,
  })
  .strict();

export const scoreEvaluateSchema = z
  .object({
    profile_key: keySchema,
    subject_type: keySchema,
    subject_id: z.string().min(1).max(200),
    region_id: z.number().int().nullable().optional(),
    inputs: z
      .array(
        z
          .object({
            code: keySchema,
            value: z.number().nullable(),
            sample: z.number().int().min(0).optional(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

export const contractSchemaSaveSchema = z
  .object({
    key: keySchema,
    title: z.string().trim().min(1).max(200),
    definition: z
      .object({
        fields: z
          .array(
            z
              .object({
                name: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/),
                type: z.enum(['string', 'int', 'number', 'bool', 'array', 'object']),
                required: z.boolean().optional(),
                enum: z.array(z.string().max(200)).max(200).optional(),
                min: z.number().optional(),
                max: z.number().optional(),
                min_length: z.number().int().min(0).optional(),
                max_length: z.number().int().min(0).optional(),
                pattern: z.string().max(500).optional(),
              })
              .strict(),
          )
          .min(1)
          .max(200),
      })
      .strict(),
    reason: reasonSchema,
  })
  .strict();

export const contractValidateSchema = z
  .object({ key: keySchema, payload: z.record(z.string(), z.unknown()) })
  .strict();

export const labelUpsertSchema = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-zA-Z0-9_.-]{1,159}$/),
    namespace: keySchema,
    en: z.string().trim().min(1).max(2000),
    ar: z.string().max(2000).optional(),
    source: z.enum(['ui', 'entity', 'message', 'api', 'db']).optional(),
    description: z.string().max(500).nullable().optional(),
    reason: reasonSchema,
  })
  .strict();

export const labelResolveBatchSchema = z
  .object({
    keys: z.array(z.string().min(1).max(160)).min(1).max(500),
    locale: z.enum(['en', 'ar']).optional(),
  })
  .strict();

export const attachmentProfileSaveSchema = z
  .object({
    profile: z
      .object({
        key: keySchema,
        label_en: labelSchema,
        label_ar: labelSchema,
        module: keySchema,
        owner_types: z.array(keySchema).max(100).optional(),
        mime_types: z.array(z.string().min(3).max(200)).max(100).optional(),
        extensions: z.array(z.string().regex(/^[a-z0-9]{1,20}$/)).max(100).optional(),
        max_bytes: z.number().int().positive().optional(),
        require_virus_scan: z.boolean().optional(),
        strip_exif: z.boolean().optional(),
        retention_days: z.number().int().min(0).optional(),
        download_audit: z.boolean().optional(),
        enabled: z.boolean().optional(),
      })
      .strict(),
    reason: reasonSchema,
  })
  .strict();

export const attachmentRegisterSchema = z
  .object({
    profile_key: keySchema,
    owner_type: keySchema,
    owner_id: z.string().min(1).max(200),
    region_id: z.number().int().nullable().optional(),
    storage_key: z.string().min(1).max(500),
    original_name: z.string().trim().min(1).max(500),
    mime_type: z.string().trim().min(3).max(200),
    size_bytes: z.number().int().min(0),
    sha256: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .nullable()
      .optional(),
  })
  .strict();

export const attachmentDownloadAuditSchema = z
  .object({ purpose: z.string().max(200).nullable().optional() })
  .strict();

export const attachmentStatusSchema = z
  .object({
    status: z.enum(['quarantined', 'ready', 'rejected', 'expired', 'legal_hold']),
    scan_status: z.enum(['pending', 'clean', 'infected', 'skipped']).optional(),
    reason: reasonSchema,
  })
  .strict();

export const labelDraftSaveSchema = z.object({ key: keySchema, draft_ar: z.string().trim().min(1).max(2000), source: z.string().trim().min(1).max(60).optional(), reason: reasonSchema }).strict();
export const labelDraftReviewSchema = z.object({ approve: z.boolean(), reason: reasonSchema }).strict();
export const scoreSchemaProposeSchema = z.object({ profile_key: keySchema, subject_type: keySchema.optional() }).strict();

/** POST /engines/platform/test-matrix/evaluate: executed case ids of one run and its exact head. */
export const testMatrixEvaluateSchema = z
  .object({
    executed_case_ids: z.array(z.string().trim().min(3).max(120)).max(5000),
    exact_head: z.string().trim().regex(/^[0-9a-f]{7,64}$/).nullable().optional(),
  })
  .strict();

/** POST /engines/search/expand: one query term expanded by the stored synonym groups. */
export const searchExpandSchema = z.object({ term: z.string().trim().min(1).max(200) }).strict();
