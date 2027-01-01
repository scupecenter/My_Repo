import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import { AccessService } from '../access/access.service';
import { ATTACHMENT_OWNER_PATTERNS } from './attachment-engine';
import {
  attachmentDownloadAuditSchema,
  attachmentProfileSaveSchema,
  attachmentRegisterSchema,
  attachmentStatusSchema,
  contractSchemaSaveSchema,
  contractValidateSchema,
  corpusRegisterSchema,
  labelDraftReviewSchema,
  labelDraftSaveSchema,
  labelResolveBatchSchema,
  labelUpsertSchema,
  scoreEvaluateSchema,
  scoreProfileSaveSchema,
  scoreSchemaProposeSchema,
  searchIndexRemoveSchema,
  searchExpandSchema,
  searchIndexUpsertSchema,
  testMatrixEvaluateSchema,
} from './engines.schema';
import {
  expandSearchTerm,
  mergeUnifiedSearchHits,
  unifiedSearchCoverage,
  type CorpusRegistration,
  type SearchCoverage,
  type UnifiedSearchCompletionSettings,
} from './unified-search-completion';
import {
  matrixRunResult,
  type MatrixRunResult,
  requiredMatrixCases,
  type PlatformIntegrationTestMatrixSettings,
} from './platform-integration-test-matrix';

/**
 * Engine package H (migrations 9930-9934, contracts 0.15.9930-0.15.9934): the one API door
 * of the search, scoring, validation/contract, labels and attachment engines. Each engine's
 * core is its database function family (registry + guarded doors + audit); this service only
 * validates the request shape and calls the door, so permission, region, ranking, banding,
 * validation, label fallback and attachment profile rules live in exactly one place.
 * Consumers above (global/list/chat/settings/mobile search, dashboard RAG and data quality,
 * web/mobile/Connect labels and validators, documents/media/QC/message attachments) register
 * a corpus, profile, schema or label here instead of re-implementing the rule.
 */
@Injectable()
export class EnginesService extends DoorService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db);
  }


  /** Kill Switch + Dry-Run + background-tick + AI operator lock state (9999999 registry keys, OFF by default). */
  async switches(query: Query = {}): Promise<unknown> {
    // Delete/retention dry-runs ride this existing door (engines guard 10:
    // no new controller route): ?dry_run=user-delete&user_id= or
    // ?dry_run=retention&table=&before= counts only, writes nothing.
    const dryRun = oneParam(query, 'dry_run');
    if (dryRun === 'user-delete') return this.userDeleteDryRun(oneParam(query, 'user_id') ?? '');
    if (dryRun === 'retention') return this.retentionDryRun(oneParam(query, 'table') ?? '', oneParam(query, 'before') ?? '');
    if (dryRun !== undefined) {
      throw problems.validation([{ path: '/dry_run', code: 'invalid', message: 'dry_run is user-delete or retention.' }]);
    }
    return this.callJ(Prisma.sql`SELECT jsonb_build_object(
      'kill_switch', engines_kill_switch_on(),
      'dry_run', engines_dry_run_on(),
      'background_tick', calc_setting('engines.background_tick', '{}'::jsonb),
      'ai_operator_lock', calc_setting('ai.actions.operator_lock', '{}'::jsonb)) AS j`);
  }


  /** Delete/retention dry-runs (9999993): counts only, writes nothing. */
  async userDeleteDryRun(userId: string): Promise<unknown> {
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw problems.validation([{ path: '/userId', code: 'invalid', message: 'The user id.' }]);
    return this.callJ(Prisma.sql`SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) AS j FROM user_delete_dry_run(${userId}::uuid) r`);
  }

  async retentionDryRun(table: string, before: string): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(table) || Number.isNaN(Date.parse(before))) {
      throw problems.validation([{ path: '/table', code: 'invalid', message: 'The table and before timestamp.' }]);
    }
    return this.callJ(Prisma.sql`SELECT retention_dry_run(${table}, ${before}::timestamptz) AS j`);
  }


  /** Entity/relations reports (9999991/9999992/9999994): orphans, enforce ratio, RLS coverage, link gaps. Reads only. */
  async entityReports(): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT jsonb_build_object(
      'orphans', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM polymorphic_orphan_report() r), '[]'::jsonb),
      'enforce', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM register_link_enforce_report() r), '[]'::jsonb),
      'rls', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rls_coverage_report() r), '[]'::jsonb),
      'link_gaps', engines_entity_reports_json() -> 'link_gaps',
      'check_gaps', engines_entity_reports_json() -> 'check_gaps',
      'delete_matrix', engines_entity_reports_json() -> 'delete_matrix',
      'attachment_owners', engines_entity_reports_json() -> 'attachment_owners',
      'rls_closure', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rls_closure_report() r WHERE r.verdict <> 'closed'), '[]'::jsonb),
      'fk_closure', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM fk_closure_report r), '[]'::jsonb),
      'table_classes', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM (
          SELECT class, count(*) AS tables FROM entity_table_classification GROUP BY class) r), '[]'::jsonb),
      'column_classes', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM column_class_census() r), '[]'::jsonb),
      'link_registry', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM (
          SELECT disposition, count(*) AS columns FROM entity_link_registry GROUP BY disposition) r), '[]'::jsonb),
      'check_closure_held', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM check_closure_report r WHERE NOT r.validated), '[]'::jsonb)) AS j`);
  }

  /** Lineage for one record (9999992 edges + 9999991 record_lineage). Reads only. */
  async lineage(kind: string, id: string): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(kind) || !id || id.length > 200) {
      throw problems.validation([{ path: '/kind', code: 'invalid', message: 'The entity kind and id.' }]);
    }
    return this.callJ(Prisma.sql`SELECT jsonb_build_object(
      'edges', lineage_of(${kind}, ${id}), 'record', record_lineage_checked(${kind}, ${id})) AS j`);
  }

  /** Capture one lineage edge (9999992 lineage_capture). */
  async lineageCapture(body: unknown): Promise<unknown> {
    const b = body as { subject_kind?: string; subject_id?: string; source_kind?: string; source_id?: string; snapshot?: unknown };
    if (!b?.subject_kind || !b?.subject_id || !b?.source_kind || !b?.source_id) {
      throw problems.validation([{ path: '/', code: 'invalid', message: 'subject_kind, subject_id, source_kind and source_id are required.' }]);
    }
    return this.callJ(Prisma.sql`SELECT lineage_capture(${b.subject_kind}, ${b.subject_id}, ${b.source_kind}, ${b.source_id}, ${JSON.stringify(b.snapshot ?? {})}::jsonb) AS j`);
  }

  async deleteImpactDryRun(table: string): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(table)) throw problems.validation([{ path: '/table', code: 'invalid', message: 'The table.' }]);
    return this.callJ(Prisma.sql`SELECT delete_impact_dry_run_checked(${table}) AS j`);
  }

  /** Counters and settings of all five engines, for the settings screens and health checks. */
  async status(query: Query = {}): Promise<unknown> {
    // Entity/lineage/delete-impact reports ride this existing door
    // (engines guard 10: no new controller route).
    const report = oneParam(query, 'report');
    if (report === 'entity') return this.entityReports();
    if (report === 'lineage') return this.lineage(oneParam(query, 'kind') ?? '', oneParam(query, 'id') ?? '');
    if (report === 'delete-impact') return this.deleteImpactDryRun(oneParam(query, 'table') ?? '');
    if (report !== undefined) {
      throw problems.validation([{ path: '/report', code: 'invalid', message: 'report is entity, lineage or delete-impact.' }]);
    }
    return this.callJ(Prisma.sql`SELECT jsonb_build_object(
      'search', jsonb_build_object('settings', search_engine_cfg(),
        'corpora', (SELECT count(*) FROM search_corpora), 'entries', (SELECT count(*) FROM search_index_entries)),
      'scoring', jsonb_build_object('settings', scoring_engine_cfg(),
        'profiles', (SELECT count(*) FROM score_profiles), 'history', (SELECT count(*) FROM score_history)),
      'contract', jsonb_build_object('settings', contract_engine_cfg(),
        'schemas', (SELECT count(*) FROM contract_schemas)),
      'labels', jsonb_build_object('settings', label_engine_cfg(),
        'labels', (SELECT count(*) FROM label_catalogue),
        'missing_arabic', (SELECT count(*) FROM label_catalogue WHERE enabled AND btrim(ar) = '')),
      'attachments', jsonb_build_object('settings', attachment_engine_cfg(),
        'profiles', (SELECT count(*) FROM attachment_profiles), 'attachments', (SELECT count(*) FROM attachments)),
      'can_write', app_user_is_system_admin(app_actor())) AS j`);
  }

  // Search (9930)
  searchCorpora() {
    return this.callJ(Prisma.sql`SELECT search_corpora_json() AS j`);
  }
  registerCorpus(body: unknown) {
    const b = parse(corpusRegisterSchema, body);
    return this.callJ(
      Prisma.sql`SELECT search_corpus_register(${b.key}, ${b.label_en}, ${b.label_ar}, ${b.module}, ${b.scope_kind},
        ${b.owner_package ?? null}, ${b.weight ?? null}, ${b.enabled ?? null}, ${b.reason}) AS j`,
    );
  }
  async search(q: Query) {
    const text = oneParam(q, 'q') ?? '';
    const corpora = (oneParam(q, 'corpora') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const limit = Number(oneParam(q, 'limit') ?? '10');
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is 1 to 200.' }]);
    }
    const grouped = (await this.callJ(
      Prisma.sql`SELECT search_engine_query(${text}, ${corpora.length ? corpora : null}::text[], ${limit}) AS j`,
    )) as { corpus_key: string; label_en: string; label_ar: string;
      items: { corpus_key: string; entity_id: string; title: string; subtitle: string | null;
        href: string; region_id: number | null; rank: number }[] }[];
    // Unified completion (stored setting): while enabled, hits merge across
    // corpora (weighted, de-duplicated, capped); region scope was already
    // enforced in SQL, so no caller-region list is applied again here.
    const settings = await this.storedSetting<UnifiedSearchCompletionSettings>('search.unified_completion');
    if (!settings?.enabled) return grouped;
    const flat = grouped.flatMap((g) => g.items.map((i) => ({
      corpus: i.corpus_key, entityId: i.entity_id, title: i.title, href: i.href,
      score: Number(i.rank), regionId: i.region_id, item: i, group: g,
    })));
    const merged = mergeUnifiedSearchHits(settings, flat, null) as typeof flat;
    const keep = new Set(merged.map((h) => h.item));
    return grouped
      .map((g) => ({ ...g, items: g.items.filter((i) => keep.has(i)) }))
      .filter((g) => g.items.length > 0);
  }
  indexUpsert(body: unknown) {
    // Lineage capture rides this existing write door (engines guard 10):
    // a body with a lineage object captures that edge instead.
    const lineage = (body as { lineage?: unknown } | null)?.lineage;
    if (lineage !== undefined) return this.lineageCapture(lineage);
    const b = parse(searchIndexUpsertSchema, body);
    return this.callJ(
      Prisma.sql`SELECT search_index_upsert(${b.corpus_key}, ${b.entity_id}, ${b.title}, ${b.subtitle ?? null},
        ${b.href}, ${b.region_id ?? null}, ${b.body ?? ''}) AS j`,
    );
  }
  indexRemove(body: unknown) {
    const b = parse(searchIndexRemoveSchema, body);
    return this.callJ(Prisma.sql`SELECT search_index_remove(${b.corpus_key}, ${b.entity_id}) AS j`);
  }

  // Scoring (9931)
  scoreProfiles() {
    return this.callJ(Prisma.sql`SELECT score_profiles_json() AS j`);
  }
  saveScoreProfile(body: unknown) {
    const b = parse(scoreProfileSaveSchema, body);
    return this.callJ(
      Prisma.sql`SELECT score_profile_save(${JSON.stringify(b.profile)}::jsonb, ${b.reason}) AS j`,
    );
  }
  evaluateScore(body: unknown) {
    const b = parse(scoreEvaluateSchema, body);
    return this.callJ(
      Prisma.sql`SELECT score_evaluate(${b.profile_key}, ${b.subject_type}, ${b.subject_id},
        ${b.region_id ?? null}, ${JSON.stringify(b.inputs)}::jsonb) AS j`,
    );
  }
  scoreHistory(q: Query) {
    const limit = Number(oneParam(q, 'limit') ?? '50');
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is 1 to 500.' }]);
    }
    return this.callJ(
      Prisma.sql`SELECT score_history_json(${oneParam(q, 'profile_key') ?? null},
        ${oneParam(q, 'subject_type') ?? null}, ${oneParam(q, 'subject_id') ?? null}, ${limit}) AS j`,
    );
  }

  // Validation / contract (9932)
  contractSchemas() {
    return this.callJ(Prisma.sql`SELECT contract_schemas_json() AS j`);
  }
  saveContractSchema(body: unknown) {
    const b = parse(contractSchemaSaveSchema, body);
    return this.callJ(
      Prisma.sql`SELECT contract_schema_save(${b.key}, ${b.title}, ${JSON.stringify(b.definition)}::jsonb, ${b.reason}) AS j`,
    );
  }
  validateContract(body: unknown) {
    const b = parse(contractValidateSchema, body);
    return this.callJ(
      Prisma.sql`SELECT contract_validate(${b.key}, ${JSON.stringify(b.payload)}::jsonb) AS j`,
    );
  }

  // Labels (9933)
  labels(q: Query) {
    return this.callJ(
      Prisma.sql`SELECT labels_json(${oneParam(q, 'namespace') ?? null}, ${oneParam(q, 'prefix') ?? null}) AS j`,
    );
  }
  upsertLabel(body: unknown) {
    const b = parse(labelUpsertSchema, body);
    return this.callJ(
      Prisma.sql`SELECT label_upsert(${b.key}, ${b.namespace}, ${b.en}, ${b.ar ?? ''}, ${b.source ?? null},
        ${b.description ?? null}, ${b.reason}) AS j`,
    );
  }
  resolveLabel(q: Query) {
    const key = oneParam(q, 'key') ?? '';
    if (!key) {
      throw problems.validation([{ path: '/key', code: 'required', message: 'key is required.' }]);
    }
    return this.callJ(Prisma.sql`SELECT label_resolve(${key}, ${oneParam(q, 'locale') ?? 'en'}) AS j`);
  }
  resolveLabelsBatch(body: unknown) {
    const b = parse(labelResolveBatchSchema, body);
    return this.callJ(
      Prisma.sql`SELECT label_resolve_batch(${b.keys}::text[], ${b.locale ?? 'en'}) AS j`,
    );
  }

  // Arabic label drafts + score schema generation (10970), both off by default in Settings
  labelDrafts(q: Query) {
    const limit = Number(oneParam(q, 'limit') ?? 100);
    return this.callJ(Prisma.sql`SELECT label_draft_queue(${Number.isInteger(limit) ? limit : 100}::int) AS j`);
  }
  saveLabelDraft(body: unknown) {
    const b = parse(labelDraftSaveSchema, body);
    return this.callJ(Prisma.sql`SELECT label_draft_save(${b.key}, ${b.draft_ar}, ${b.source ?? null}, ${b.reason}) AS j`);
  }
  reviewLabelDraft(id: string, body: unknown) {
    const ref = parse(uuidSchema, id);
    const b = parse(labelDraftReviewSchema, body);
    return this.callJ(Prisma.sql`SELECT label_draft_review(${ref}::uuid, ${b.approve}::boolean, ${b.reason}) AS j`);
  }
  proposeScoreSchema(body: unknown) {
    const b = parse(scoreSchemaProposeSchema, body);
    return this.callJ(Prisma.sql`SELECT score_schema_propose(${b.profile_key}, ${b.subject_type ?? null}) AS j`);
  }

  // Attachments (9934)
  attachmentProfiles() {
    return this.callJ(Prisma.sql`SELECT attachment_profiles_json() AS j`);
  }
  saveAttachmentProfile(body: unknown) {
    const b = parse(attachmentProfileSaveSchema, body);
    return this.callJ(
      Prisma.sql`SELECT attachment_profile_save(${JSON.stringify(b.profile)}::jsonb, ${b.reason}) AS j`,
    );
  }
  async registerAttachment(body: unknown) {
    const b = parse(attachmentRegisterSchema, body);
    const out = await this.callJ(
      Prisma.sql`SELECT attachment_register(${b.profile_key}, ${b.owner_type}, ${b.owner_id},
        ${b.region_id ?? null}, ${b.storage_key}, ${b.original_name}, ${b.mime_type},
        ${b.size_bytes}::bigint, ${b.sha256 ?? null}) AS j`,
    );
    // Unified attachment engine store (9999997): when the profile is one
    // of the 9 owner patterns, the same attachment lands on
    // attachment_records with its lifecycle event on the one outbox.
    if (ATTACHMENT_OWNER_PATTERNS.some((p) => p.pattern === b.profile_key)) {
      await this.callJ(Prisma.sql`SELECT attachment_engine_register(${b.profile_key},
        ${b.owner_id}, ${b.storage_key}, ${b.original_name}, ${b.mime_type},
        ${b.size_bytes}::bigint, ${b.sha256 ?? null})::text AS j`);
    }
    return out;
  }
  listAttachments(q: Query) {
    const ownerType = oneParam(q, 'owner_type') ?? '';
    const ownerId = oneParam(q, 'owner_id') ?? '';
    if (!ownerType || !ownerId) {
      throw problems.validation([
        { path: '/owner_type', code: 'required', message: 'owner_type and owner_id are required.' },
      ]);
    }
    return this.callJ(Prisma.sql`SELECT attachment_list_json(${ownerType}, ${ownerId}) AS j`);
  }
  downloadAudit(id: string, body: unknown) {
    const parsedId = parse(uuidSchema, id);
    const b = parse(attachmentDownloadAuditSchema, body ?? {});
    return this.callJ(
      Prisma.sql`SELECT attachment_download_audit(${parsedId}::uuid, ${b.purpose ?? null}) AS j`,
    );
  }
  setAttachmentStatus(id: string, body: unknown) {
    const parsedId = parse(uuidSchema, id);
    const b = parse(attachmentStatusSchema, body);
    return this.callJ(
      Prisma.sql`SELECT attachment_set_status(${parsedId}::uuid, ${b.status}, ${b.scan_status ?? null}, ${b.reason}) AS j`,
    );
  }

  /** The stored value of one registry setting (global layer), or null when never saved. */
  private async storedSetting<T>(key: string): Promise<Partial<T> | null> {
    const value = await this.callJ(Prisma.sql`SELECT calc_setting(${key}, 'null'::jsonb) AS j`);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Partial<T>) : null;
  }

  /**
   * GET /engines/search/coverage: unified search completion over the STORED
   * search.unified_completion setting and the registered corpora. The setting
   * is no longer inert: enabling it in Settings changes this answer, and the
   * synonym expansion below feeds query building.
   */
  async searchCoverage(): Promise<SearchCoverage & { setting_key: string }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const settings = await this.storedSetting<UnifiedSearchCompletionSettings>('search.unified_completion');
    const corpora = (await this.callJ(Prisma.sql`SELECT search_corpora_json() AS j`)) as
      | { corpora?: { key?: unknown; enabled?: unknown }[] }
      | { key?: unknown; enabled?: unknown }[]
      | null;
    const rows = Array.isArray(corpora) ? corpora : (corpora?.corpora ?? []);
    const registered: CorpusRegistration[] = rows
      .filter((r): r is { key: string; enabled?: unknown } => typeof r?.key === 'string')
      .map((r) => ({ key: r.key, enabled: r.enabled !== false }));
    return { setting_key: 'search.unified_completion', ...unifiedSearchCoverage(settings, registered) };
  }

  /** POST /engines/search/expand: admin synonym expansion from the stored setting (identity while off). */
  async expandStoredSearchTerm(body: unknown): Promise<{ term: string; expanded: string[] }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const b = parse(searchExpandSchema, body);
    const settings = await this.storedSetting<UnifiedSearchCompletionSettings>('search.unified_completion');
    return { term: b.term, expanded: expandSearchTerm(settings, b.term) };
  }


  /**
   * POST /engines/platform/test-matrix/evaluate: the stored
   * platform.integration_test_matrix setting decides the required cases; the
   * caller reports what one run executed and its exact head. Runs nothing.
   */
  async evaluateTestMatrix(body: unknown): Promise<MatrixRunResult & { setting_key: string; required_cases: string[] }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const b = parse(testMatrixEvaluateSchema, body);
    const settings = await this.storedSetting<PlatformIntegrationTestMatrixSettings>('platform.integration_test_matrix');
    return {
      setting_key: 'platform.integration_test_matrix',
      required_cases: requiredMatrixCases(settings),
      ...matrixRunResult(settings, b.executed_case_ids, b.exact_head ?? null),
    };
  }
}
