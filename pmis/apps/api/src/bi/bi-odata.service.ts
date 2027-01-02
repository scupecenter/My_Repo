import { Inject, Injectable, Optional } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { makeVault } from '../integrations/framework/secret-vault';
import { biConfigCanonical, biMapRow, biOdataFingerprint, biResolveMapping, type BiConflictPolicy } from './bi-package';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { BiGateService } from './bi-gate';
import { BI_DATASET_SOURCE, BI_SINCE_RE, type BiColumn, type BiDatasetRead, type BiDatasetSource } from './bi-dataset-source';
import { MaskedFieldsService, maskRun } from '../auth/masked-fields.service';
import { applyQuery, metadataXml, ODataError, parseQuery, serviceDocument as serviceDocJson } from './odata';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One OData identifier for a dataset key or a column code: letters, digits and underscores only, never leading with a digit, unique inside its set. */
function odName(raw: string, taken: Set<string>): string {
  let n = raw.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(n)) n = `_${n}`;
  let out = n;
  let i = 2;
  while (taken.has(out)) { out = `${n}_${i}`; i++; }
  taken.add(out);
  return out;
}

/** The custom (non-$) query parameters of the feed, validated; any other non-$ parameter is refused, never silently ignored. */
function readParams(raw: Record<string, unknown>): { region_id?: number; from?: string; to?: string; since?: string } {
  const out: { region_id?: number; from?: string; to?: string; since?: string } = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('$')) continue;
    const s = typeof v === 'string' ? v : undefined;
    if (k === 'region_id') {
      if (s === undefined || !/^\d{1,2}$/.test(s) || Number(s) < 1) throw new ODataError(k, 'region_id is a whole number from 1 to 99.');
      out.region_id = Number(s);
    } else if (k === 'from' || k === 'to') {
      if (s === undefined || !DATE_RE.test(s)) throw new ODataError(k, `${k} is a date YYYY-MM-DD.`);
      out[k] = s;
    } else if (k === 'since') {
      if (s === undefined || !BI_SINCE_RE.test(s)) throw new ODataError(k, 'since is an ISO 8601 datetime with seconds and a zone, like 2026-01-31T00:00:00Z.');
      out.since = s;
    } else {
      throw new ODataError(k, `The query parameter ${k} is not supported.`);
    }
  }
  return out;
}

function checkFormat(raw: Record<string, unknown>): void {
  const f = raw.$format;
  if (f !== undefined && f !== 'json') throw new ODataError('$format', 'Only $format=json is supported.');
}

/** The next page link: the same query with $skip advanced by one page and $top reduced to what remains of the client's $top. */
function nextLink(base: string, setName: string, raw: Record<string, unknown>, skip: number, top: number | undefined): string {
  const p = new URLSearchParams();
  for (const k of ['$filter', '$select', '$orderby', '$count', 'region_id', 'from', 'to', 'since']) {
    const v = raw[k];
    if (typeof v === 'string') p.set(k, v);
  }
  p.set('$skip', String(skip));
  if (top !== undefined) p.set('$top', String(top));
  return `${base}/${setName}?${p.toString()}`;
}

/**
 * The OData v4 read-only layer of the BI feed (migration 1701, docs/spec/bi-feed.md, step 4): the service document, $metadata and the entity sets of a
 * BiDatasetSource over /bi/odata, with $top/$skip/$filter/$select/$orderby/$count, server-driven paging (page size is at most the row cap, the rest is a
 * nextLink) and one audit row per read. Same gate as the JSON feed: every call passes bi_feed_gate() first. Nothing here writes.
 */
@Injectable()
export class BiODataService extends BiGateService {
  constructor(db: DbService, @Inject(BI_DATASET_SOURCE) private readonly source: BiDatasetSource,
    private readonly masked: MaskedFieldsService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig) {
    super(db);
  }

  /** Read-side BI config (allowlist, mapping, sealed secret state). */
  private async readState(): Promise<{
    datasets: string[]; field_map: Record<string, string>; conflict_policy: BiConflictPolicy;
    push_url: string | null; tested_fingerprint: string | null;
    secret_enc: string; secret_fingerprint: string | null;
  }> {
    const rows = await this.db.tx.$queryRaw<{ r: never }[]>(Prisma.sql`SELECT bi_odata_read_state() AS r`)
      .catch(() => [] as { r: never }[]);
    const r = (rows[0]?.r ?? {}) as Record<string, unknown>;
    return {
      datasets: Array.isArray(r.datasets) ? r.datasets as string[] : [],
      field_map: (r.field_map ?? {}) as Record<string, string>,
      conflict_policy: (r.conflict_policy ?? 'manual') as BiConflictPolicy,
      push_url: (r.push_url ?? null) as string | null,
      tested_fingerprint: (r.tested_fingerprint ?? null) as string | null,
      secret_enc: typeof r.secret_enc === 'string' ? r.secret_enc : '',
      secret_fingerprint: (r.secret_fingerprint ?? null) as string | null,
    };
  }

  /** Secret verified on every OData read of exposed datasets: the sealed
   *  secret must unseal, the recorded Test fingerprint must match the exact
   *  current configuration, and a presented x-bi-odata-secret must equal it. */
  async verifyOdataSecret(presented?: string): Promise<Awaited<ReturnType<BiODataService['readState']>>> {
    const cfg = await this.readState();
    if (cfg.datasets.length === 0) return cfg;
    let secret: Buffer | null = null;
    if (this.config?.fileEnc && cfg.secret_enc) {
      try { secret = Buffer.from(makeVault(this.config.fileEnc).decrypt('bi_odata', cfg.secret_enc), 'utf8'); }
      catch { secret = null; }
    }
    const fp = biOdataFingerprint(cfg.datasets, cfg.secret_fingerprint, biConfigCanonical(cfg));
    if (!secret || cfg.tested_fingerprint !== fp) {
      throw problems.forbidden('action_forbidden',
        'The BI OData secret/Test fingerprint does not match the exposed configuration; run Test connection in Settings.');
    }
    if (presented !== undefined) {
      const given = Buffer.from(presented, 'utf8');
      if (given.length !== secret.length || !timingSafeEqual(given, secret)) {
        throw problems.unauthenticated('The BI OData secret does not match.');
      }
    }
    return cfg;
  }

  /** Queue a mapping conflict once (deterministic dedupe); never blocks a read. */
  private async recordConflicts(dataset: string, conflicts: string[], policy: BiConflictPolicy): Promise<void> {
    if (conflicts.length === 0) return;
    await this.db.tx.$queryRaw(Prisma.sql`SELECT bi_mapping_conflict_record(
      ${dataset}::text, ${JSON.stringify(conflicts)}::jsonb, ${policy}::text) AS r`).catch((err: unknown) => { console.warn('[p1] bi-odata.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
  }

  private audit(dataset: string, rows: number, page: number): Promise<void> {
    return this.auditRead(dataset, rows, page);
  }

  /** The datasets the caller may read as OData set names: the sanitised form of each key, unique in list order, so metadata and requests map the same way. */
  private async sets(auth: AuthContext): Promise<{ set: string; key: string }[]> {
    const taken = new Set<string>();
    return (await this.source.list(auth)).map((d) => ({ set: odName(d.key, taken), key: d.key }));
  }

  /** One read shaped for OData: a synthetic Int32 key row_id (1-based position in this run) and sanitised property names (a real row_id column survives as row_id_2). */
  private shape(run: BiDatasetRead, cfg?: Awaited<ReturnType<BiODataService['readState']>>):
    { columns: BiColumn[]; rows: Record<string, unknown>[]; conflicts: string[] } {
    const resolved = biResolveMapping(run.columns.map((c) => c.code),
      cfg?.field_map ?? {}, cfg?.conflict_policy ?? 'manual');
    const shadowed = new Set(resolved.shadowed);
    const visible = run.columns.filter((c) => !shadowed.has(c.code));
    const taken = new Set<string>(['row_id']);
    const map = visible.map((c) => ({
      from: c.code, to: odName(resolved.effective[c.code] ?? c.code, taken),
      kind: c.kind, label_en: c.label_en,
    }));
    const columns: BiColumn[] = [{ code: 'row_id', label_en: 'Row', kind: 'number' }, ...map.map((m) => ({ code: m.to, label_en: m.label_en, kind: m.kind }))];
    const rows = run.rows.map((r, i) => {
      const mapped = biMapRow(r, resolved.effective);
      const o: Record<string, unknown> = { row_id: i + 1 };
      for (const m of map) o[m.to] = mapped[resolved.effective[m.from] ?? m.from] ?? null;
      return o;
    });
    return { columns, rows, conflicts: resolved.conflicts };
  }

  private async find(auth: AuthContext, setName: string): Promise<{ key: string }> {
    const found = (await this.sets(auth)).find((s) => s.set === setName);
    if (!found) throw problems.notFound('Entity set');
    return found;
  }

  /** GET /bi/odata: the service document (JSON, odata.metadata=minimal). */
  async serviceDocument(auth: AuthContext, base: string, presentedSecret?: string): Promise<Record<string, unknown>> {
    await this.gate();
    await this.verifyOdataSecret(presentedSecret);
    const sets = await this.sets(auth);
    await this.audit('datasets', sets.length, 1);
    return serviceDocJson(base, sets.map((s) => s.set)) as Record<string, unknown>;
  }

  /** GET /bi/odata/$metadata: the CSDL document. Each listed dataset is read once for its columns. */
  async metadata(auth: AuthContext, presentedSecret?: string): Promise<string> {
    await this.gate();
    const cfg = await this.verifyOdataSecret(presentedSecret);
    const sets = await this.sets(auth);
    const shaped: { key: string; columns: BiColumn[] }[] = [];
    for (const s of sets) {
      const run = maskRun(await this.source.read(auth, s.key, {}), await this.masked.forScope('feed'));
      if (run) shaped.push({ key: s.set, columns: this.shape(run, cfg).columns });
    }
    await this.audit('datasets', shaped.length, 1);
    return metadataXml(shaped);
  }

  /** GET /bi/odata/:set: one page of an entity set. The page size is the client's $top clamped to the row cap (the cap when no $top); a nextLink carries the rest. */
  async entitySet(auth: AuthContext, setName: string, raw: Record<string, unknown>, base: string, presentedSecret?: string): Promise<Record<string, unknown>> {
    const cap = await this.gate();
    const cfg = await this.verifyOdataSecret(presentedSecret);
    const params = readParams(raw);
    checkFormat(raw);
    const found = await this.find(auth, setName);
    const run = maskRun(await this.source.read(auth, found.key, params), await this.masked.forScope('feed'));
    if (!run) throw problems.notFound('Entity set');
    const { columns, rows, conflicts } = this.shape(run, cfg);
    await this.recordConflicts(found.key, conflicts, cfg.conflict_policy);
    const q = parseQuery(raw, columns, cap);
    const clientTop = typeof raw.$top === 'string' ? Number(raw.$top) : undefined;
    const pageSize = Math.min(clientTop ?? cap, cap);
    const page = applyQuery(rows, { ...q, top: pageSize });
    const body: Record<string, unknown> = { '@odata.context': `${base}/$metadata#${setName}`, '@workspace.watermark': run.as_of, value: page.rows };
    if (q.count) body['@odata.count'] = page.total;
    const remaining = clientTop === undefined ? undefined : clientTop - pageSize;
    if (page.more && (remaining === undefined || remaining > 0)) body['@odata.nextLink'] = nextLink(base, setName, raw, q.skip + pageSize, remaining);
    await this.audit(found.key, page.rows.length, pageSize > 0 ? Math.floor(q.skip / pageSize) + 1 : 1);
    return body;
  }

  /** GET /bi/odata/:set/$count: the count after $filter as plain text. Only $filter and the feed's own parameters apply. */
  async count(auth: AuthContext, setName: string, raw: Record<string, unknown>, presentedSecret?: string): Promise<string> {
    const cap = await this.gate();
    const cfg = await this.verifyOdataSecret(presentedSecret);
    const params = readParams(raw);
    checkFormat(raw);
    for (const k of Object.keys(raw)) if (k.startsWith('$') && k !== '$filter' && k !== '$format') throw new ODataError(k, `The query option ${k} does not apply to $count.`);
    const found = await this.find(auth, setName);
    const run = maskRun(await this.source.read(auth, found.key, params), await this.masked.forScope('feed'));
    if (!run) throw problems.notFound('Entity set');
    const { columns, rows, conflicts } = this.shape(run, cfg);
    await this.recordConflicts(found.key, conflicts, cfg.conflict_policy);
    const q = parseQuery(raw, columns, cap);
    const total = applyQuery(rows, { ...q, top: 0, skip: 0 }).total;
    await this.audit(found.key, total, 0);
    return String(total);
  }
}
