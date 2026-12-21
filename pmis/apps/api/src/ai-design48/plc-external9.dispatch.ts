import {
  plcCacheFresh, plcCacheKey, plcConnectorProblems, plcEgressAllowed, plcEgressPlan,
  plcFactUsable, plcKillSwitchActive, plcReconcile, plcSourceEnabled, plcSourceFailure,
  PLC_EXTERNAL_STORAGE, type PlcConnector, type PlcDataClass, type PlcExternalFact,
} from '../ai/plc-external-read.rules';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';
import { type Body, str, optStr } from './dispatch-helpers';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/outbound.service';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
const CLASSES = ['public', 'internal', 'confidential', 'personal', 'financial', 'sensitive_location'];
export const PLCEXTERNAL9_OPS: Ai48Op[] = [
  { op: 'connector-read', item: 'PLC-117', write: true, fields: [f('connectorKey', 'Connector key (stored settings)', 'مفتاح الموصل (إعدادات محفوظة)'), f('source', 'Source (contracts/documents/maps/sites/vendors/prices)', 'المصدر'), f('destination', 'Allowlisted destination host', 'وجهة مسموحة'), f('path', 'Read path (optional)', 'مسار القراءة (اختياري)'), f('project', 'Project code (optional)', 'رمز المشروع (اختياري)')] },
  { op: 'connector-register', item: 'PLC-118', write: true, fields: [f('key', 'Connector key', 'مفتاح الموصل'), f('name', 'Name', 'الاسم'), f('owner', 'Owner', 'المالك'), f('environment', 'Environment', 'البيئة'), f('tenantId', 'Tenant id', 'معرف المستأجر'), f('readScope', 'Read scope (comma separated)', 'نطاق القراءة'), f('allowlist', 'Destination allowlist (comma separated)', 'قائمة الوجهات'), f('classification', 'Classification', 'التصنيف', 'select', CLASSES), f('retentionHours', 'Retention hours (max 720)', 'ساعات الاحتفاظ', 'number'), f('sources', 'Sources enabled (comma separated)', 'المصادر المفعلة')] },
  { op: 'egress-plan', item: 'PLC-119', write: true, fields: [f('connectorKey', 'Connector key (stored settings)', 'مفتاح الموصل'), f('destination', 'Destination host', 'الوجهة'), f('fields', 'Fields name|class|needed|value per line', 'الحقول اسم|تصنيف|لازم|قيمة لكل سطر', 'textarea')] },
  { op: 'classification-check', item: 'PLC-120', write: true, fields: [f('dataClass', 'Data class', 'تصنيف البيانات', 'select', CLASSES), f('purpose', 'Purpose', 'الغرض')] },
  { op: 'fact-provenance', item: 'PLC-121', write: true, fields: [f('value', 'Fact value', 'قيمة الحقيقة'), f('source', 'Source', 'المصدر'), f('ref', 'Source reference / link', 'مرجع المصدر'), f('validUntil', 'Valid until (ISO)', 'سارية حتى'), f('freshnessHours', 'Freshness limit hours', 'حد الحداثة بالساعات', 'number'), f('sourceConfidence', 'Source confidence 0..1', 'ثقة المصدر', 'number'), f('extractionConfidence', 'Extraction confidence 0..1', 'ثقة الاستخراج', 'number')] },
  { op: 'reconcile', item: 'PLC-122', write: true, fields: [f('facts', 'Facts value|source|ref per line (empty = unavailable)', 'الحقائق قيمة|مصدر|مرجع لكل سطر', 'textarea'), f('field', 'Draft field', 'حقل المسودة')] },
  { op: 'cache-plan', item: 'PLC-123', write: true, fields: [f('project', 'Project code', 'رمز المشروع'), f('source', 'Source', 'المصدر'), f('version', 'Source version', 'إصدار المصدر'), f('ttlHours', 'TTL hours', 'ساعات الصلاحية', 'number'), f('revoked', 'Permission revoked (invalidate)', 'سُحبت الصلاحية', 'boolean')] },
  { op: 'storage-policy', item: 'PLC-124', write: true, fields: [f('retentionHours', 'Content retention hours', 'ساعات احتفاظ المحتوى', 'number'), f('trainingRequested', 'Request training use', 'طلب استخدام للتدريب', 'boolean')] },
  { op: 'kill-switch', item: 'PLC-125', write: true, fields: [f('level', 'Kill-switch level', 'مستوى مفتاح الإيقاف', 'select', ['global', 'tenant', 'project', 'connector', 'model', 'capability']), f('source', 'Failed source (optional)', 'المصدر الفاشل (اختياري)')] },
];
const list = (b: Body, k: string): string[] => (optStr(b, k) ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** Stored settings only: the body can never supply or widen a connector,
 *  allowlist, allowance or kill switch (PLC-117/118/120/125). */
function stored(settings: Record<string, unknown>) {
  const connectors = (Array.isArray(settings.connectors) ? settings.connectors : []) as PlcConnector[];
  const allowances = (settings.allowances ?? {}) as Partial<Record<PlcDataClass, boolean>>;
  const kill = (settings.kill_switches ?? {}) as Record<string, boolean>;
  return { enabled: settings.enabled === true, liveFetch: settings.liveFetch === true, connectors, allowances, kill,
    ratePerHour: Number(settings.rate_limit_per_hour ?? 60), timeoutSeconds: Number(settings.timeout_seconds ?? 30),
    costCapPerDay: Number(settings.cost_cap_per_day ?? 0) };
}
function connector(settings: Record<string, unknown>, key: string): PlcConnector {
  const c = stored(settings).connectors.find((x) => x.key === key);
  if (!c) throw new Error(`connector ${key} is not in the stored settings; register it in Settings first (PLC-118)`);
  return c;
}

export async function runPlcExternal9(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = PLCEXTERNAL9_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const cfg = stored(settings);
  switch (op) {
    case 'connector-read': {
      // PLC-117: read-only external data during draft creation. Per-connector
      // + per-source enablement from stored settings; live HTTPS GET only to
      // an allowlisted host, bounded by rate/timeout/cost caps; any failure
      // is a labelled gap with manual fallback, never an estimate.
      const c = connector(settings, str(body, 'connectorKey'));
      const source = str(body, 'source'); const destination = str(body, 'destination');
      const prior = await store.listRecords('PLC-117', 'connector-read', null, 200);
      const hourAgo = Date.now() - 3600_000;
      const recent = prior.filter((r) => Date.parse(r.created_at) > hourAgo).length;
      let decision = 'read'; let reason = 'connector and source enabled in stored settings';
      if (!cfg.enabled) { decision = 'refused_disabled'; reason = 'external read is disabled in stored settings (off by default)'; }
      else if (plcKillSwitchActive(cfg.kill)) { decision = 'refused_kill_switch'; reason = 'a kill switch is active in stored settings (PLC-125)'; }
      else if (!plcSourceEnabled(true, c, source)) { decision = 'refused_source_disabled'; reason = `connector or source ${source} is not enabled, or the connector definition is incomplete`; }
      else if (!c.destination_allowlist.includes(destination)) { decision = 'refused_destination'; reason = 'destination is not on the stored allowlist (PLC-118)'; }
      else if (recent >= cfg.ratePerHour) { decision = 'rate_limited'; reason = `rate cap ${cfg.ratePerHour}/hour reached (PLC-125)`; }
      else if (cfg.costCapPerDay <= 0) { decision = 'refused_cost_cap'; reason = 'daily cost cap is 0 in stored settings; an admin must set a cap before live reads'; }
      let fact: Record<string, unknown> | null = null;
      if (decision === 'read' && cfg.liveFetch) {
        const path = optStr(body, 'path') ?? '/';
        if (!path.startsWith('/') || path.includes('..')) throw new Error('read path must be a plain absolute path');
        try {
          // Pinned delivery (Strix 2026-12-18): the allowlisted host is resolved once and
          // the connection only reaches a validated public address (no DNS rebinding).
          const resolved = await resolveWebhookUrl(`https://${destination}${path}`);
          if ('error' in resolved) throw new Error(`destination refused: ${resolved.error}`);
          const res = await requestPinnedHttpsBody(resolved.target, { method: 'GET',
            headers: { accept: 'application/json, text/plain' },
            timeoutMs: Math.min(cfg.timeoutSeconds, 60) * 1000, maxResponseBytes: 200_000 });
          const text = res.body.toString('utf8').slice(0, 20000);
          fact = { value: text, source, ref: `https://${destination}${path}`, retrieved_at: new Date().toISOString(),
            valid_until: new Date(Date.now() + 24 * 3600_000).toISOString(), freshness_limit_hours: 24,
            source_confidence: res.status >= 200 && res.status < 300 ? 0.8 : 0, extraction_confidence: 0.5, http_status: res.status,
            labelled: 'external fact, not an approved figure; enters the draft only through the governed proposal path' };
          if (res.status < 200 || res.status >= 300) { decision = 'unavailable'; reason = `source answered HTTP ${res.status}`; }
        } catch {
          decision = 'unavailable'; reason = 'live read failed or timed out; no estimate is invented (PLC-122/125)';
        }
      } else if (decision === 'read') {
        decision = 'preview_only'; reason = 'liveFetch is off in stored settings; enable it with a cost cap for a live read';
      }
      const record = await store.saveRecord({ item: 'PLC-117', kind: 'connector-read',
        title: `${c.key}:${source} ${decision}`,
        payload: { connector: c.key, source, destination, decision, reason, fact, read_only: true, external_write: false,
          fallback: decision === 'read' ? null : 'manual_entry' },
        project: optStr(body, 'project') ?? null,
        status: decision === 'read' ? 'done' : 'pending',
        links: [{ type: 'connector', id: c.key }] });
      if (decision === 'unavailable') await store.notify(record.id, ctx.scope.user_id, 'External source unavailable', reason, '/ai/plc-external');
      return { decision, reason, fact, fallback: decision === 'read' ? null : 'manual_entry', record };
    }
    case 'connector-register': {
      // PLC-118: connector editor. The definition is validated and saved as a
      // draft record; it becomes live only when an admin saves it into the
      // stored settings (two-admin rule for enabling). Secrets are refused:
      // keys live in the vault, never in a connector definition.
      const secret = /(api[_-]?key|secret|password|token|bearer\s|-----BEGIN)/i;
      for (const k of ['key', 'name', 'owner', 'readScope', 'allowlist']) if (secret.test(str(body, k))) throw new Error(`secret material refused in ${k}; keys live in the vault (PLC-118)`);
      const sources: Record<string, boolean> = {};
      for (const s of list(body, 'sources')) sources[s] = true;
      const def: PlcConnector = { key: str(body, 'key'), name: str(body, 'name'), owner: str(body, 'owner'),
        environment: str(body, 'environment'), tenant_id: str(body, 'tenantId'), enabled: false, sources,
        read_scope: list(body, 'readScope'), destination_allowlist: list(body, 'allowlist'),
        classification: str(body, 'classification') as PlcDataClass,
        retention_hours: Number(body.retentionHours ?? 0) };
      const problems = plcConnectorProblems(def);
      const record = await store.saveRecord({ item: 'PLC-118', kind: 'connector-definition',
        title: `${def.key} (${def.owner}, ${def.environment})`,
        payload: { connector: def, problems, vault: 'connector keys are referenced from the vault, never stored here',
          activation: 'admin saves into stored settings; enabling needs a second admin confirmation' },
        status: problems.length ? 'pending' : 'awaiting-approval',
        links: [{ type: 'connector', id: def.key }] });
      return { connector: def, problems, decision: problems.length ? 'incomplete' : 'awaiting_admin_settings_save', record };
    }
    case 'egress-plan': {
      // PLC-119: minimise, drop unneeded, mask, DLP/secret scan, and show
      // exactly what would leave and to where before any egress.
      const c = connector(settings, str(body, 'connectorKey'));
      const fields = str(body, 'fields').split('\n').filter(Boolean).map((l) => {
        const [name, cls, needed, ...rest] = l.split('|').map((x) => x.trim());
        return { name: name ?? '', class: (cls ?? 'internal') as PlcDataClass, needed: needed === 'true' || needed === '1', value: rest.join('|') };
      });
      const plan = plcEgressPlan(fields, str(body, 'destination'), c.destination_allowlist, cfg.allowances);
      const record = await store.saveRecord({ item: 'PLC-119', kind: 'egress-plan',
        title: `egress to ${str(body, 'destination')}: ${plan.ok ? 'allowed' : 'blocked'}`,
        payload: { destination: str(body, 'destination'), send: plan.send, dropped: plan.dropped, problems: plan.problems,
          showsWhatLeaves: true }, status: plan.ok ? 'done' : 'pending', links: [{ type: 'connector', id: c.key }] });
      return { ...plan, record };
    }
    case 'classification-check': {
      // PLC-120: confidential/personal/financial/sensitive-location never
      // egress by default; only an explicit stored admin allowance opens it.
      const cls = str(body, 'dataClass') as PlcDataClass;
      const allowed = plcEgressAllowed(cls, cfg.allowances);
      const record = await store.saveRecord({ item: 'PLC-120', kind: 'classification-decision',
        title: `${cls}: ${allowed ? 'egress allowed' : 'egress refused'}`,
        payload: { dataClass: cls, purpose: str(body, 'purpose'), allowed,
          allowanceSource: 'stored settings only; the request body cannot widen it' },
        status: allowed ? 'done' : 'pending' });
      return { dataClass: cls, allowed, decision: allowed ? 'egress_allowed' : 'egress_refused_default', record };
    }
    case 'fact-provenance': {
      // PLC-121: every external fact carries source, reference, retrieval and
      // validity, freshness limit, and separate source/extraction confidence.
      const fact: PlcExternalFact = { value: str(body, 'value'), source: str(body, 'source'), ref: str(body, 'ref'),
        retrieved_at: new Date().toISOString(), valid_until: str(body, 'validUntil'),
        freshness_limit_hours: Number(body.freshnessHours ?? 24),
        source_confidence: Number(body.sourceConfidence ?? 0), extraction_confidence: Number(body.extractionConfidence ?? 0) };
      const check = plcFactUsable(fact, new Date());
      const record = await store.saveRecord({ item: 'PLC-121', kind: 'external-fact',
        title: `${fact.source}: ${String(fact.value).slice(0, 80)}`,
        payload: { fact, usable: check.usable, problems: check.problems,
          extractionVsInference: 'extracted value and any inference stay visibly separate' },
        status: check.usable ? 'done' : 'pending', links: [{ type: 'source', id: fact.source }] });
      return { usable: check.usable, problems: check.problems, fact, record };
    }
    case 'reconcile': {
      // PLC-122: conflicting sources show both values; absence is
      // unavailable; nothing is invented and no winner is picked silently.
      const now = new Date();
      const facts: PlcExternalFact[] = (optStr(body, 'facts') ?? '').split('\n').filter(Boolean).map((l) => {
        const [value, source, ref] = l.split('|').map((x) => x.trim());
        return { value: value ?? '', source: source ?? '', ref: ref ?? null, retrieved_at: now.toISOString(),
          valid_until: new Date(now.getTime() + 24 * 3600_000).toISOString(), freshness_limit_hours: 24,
          source_confidence: 0.8, extraction_confidence: 0.8 };
      });
      const r = plcReconcile(facts, now);
      const record = await store.saveRecord({ item: 'PLC-122', kind: 'reconciliation',
        title: `${str(body, 'field')}: ${r.state}`,
        payload: { field: str(body, 'field'), state: r.state, values: r.values,
          decision: r.state === 'conflict' ? 'show_both_values_human_picks' : r.state === 'unavailable' ? 'unavailable_manual_entry' : 'single_value_labelled',
          invented: false }, status: r.state === 'single' ? 'done' : 'pending' });
      return { state: r.state, values: r.values, invented: false,
        fallback: r.state === 'unavailable' ? 'manual_entry' : null, record };
    }
    case 'cache-plan': {
      // PLC-123: cache isolated by tenant/project/permission/source/version,
      // TTL by freshness, invalidated on permission revocation or key rotation.
      const key = plcCacheKey({ tenant_id: ctx.scope.user_id, project_id: str(body, 'project'),
        permission_fingerprint: ctx.grants.slice().sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(','), source: str(body, 'source'), version: str(body, 'version') });
      const ttl = Number(body.ttlHours ?? 24);
      const fresh = plcCacheFresh({ stored_at: new Date().toISOString(), ttl_hours: ttl, revoked: body.revoked === true }, new Date());
      const record = await store.saveRecord({ item: 'PLC-123', kind: 'cache-entry',
        title: `cache ${str(body, 'source')} ${fresh ? 'fresh' : 'invalidated'}`,
        payload: { cacheKey: key, ttlHours: ttl, fresh, isolation: 'tenant/project/permission/source/version',
          invalidation: 'permission revocation, key rotation or TTL expiry' },
        project: str(body, 'project'), status: fresh ? 'active' : 'dead',
        dueAt: new Date(Date.now() + ttl * 3600_000).toISOString() });
      return { cacheKey: key, fresh, decision: fresh ? 'serve_isolated_cache' : 'invalidate_and_refetch_or_manual', record };
    }
    case 'storage-policy': {
      // PLC-124: TLS + at-rest encryption, short content retention,
      // metadata-only audit, no training (contractual and technical),
      // tenant-isolated embeddings deleted with the source.
      const retention = Number(body.retentionHours ?? 0);
      const problems: string[] = [];
      if (!(retention > 0 && retention <= PLC_EXTERNAL_STORAGE.max_content_retention_hours)) problems.push('retention_out_of_bounds');
      if (body.trainingRequested === true) problems.push('training_refused');
      const record = await store.saveRecord({ item: 'PLC-124', kind: 'storage-policy',
        title: `storage policy: ${problems.length ? problems.join(',') : 'compliant'}`,
        payload: { retentionHours: retention, storage: PLC_EXTERNAL_STORAGE, problems },
        status: problems.length ? 'pending' : 'done' });
      return { compliant: problems.length === 0, problems, storage: PLC_EXTERNAL_STORAGE, record };
    }
    case 'kill-switch': {
      // PLC-125: kill switches at every level from stored settings; a failed
      // source is a gap with manual fallback, never an estimate.
      const level = str(body, 'level');
      const active = plcKillSwitchActive(cfg.kill);
      const failure = optStr(body, 'source') ? plcSourceFailure(optStr(body, 'source')!) : null;
      const record = await store.saveRecord({ item: 'PLC-125', kind: 'kill-switch-state',
        title: `kill switch ${level}: ${active ? 'active' : 'inactive'}`,
        payload: { level, active, switches: cfg.kill, failure,
          limits: { rate_limit_per_hour: cfg.ratePerHour, timeout_seconds: cfg.timeoutSeconds, cost_cap_per_day: cfg.costCapPerDay } },
        status: active ? 'pending' : 'done' });
      if (active) await store.notify(record.id, ctx.scope.user_id, 'External read kill switch active', level, '/ai/plc-external');
      return { level, active, decision: active ? 'external_read_blocked_manual_fallback' : 'external_read_governed', failure, record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
