import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import { SyslogService } from '../auth/syslog.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { limit as opsLimit } from '../common/ops-limits';
import { matchRanges } from './search-text';

const SEARCH_TYPES = ['sites', 'registers', 'documents', 'meetings', 'people', 'contractors', 'tasks', 'warehouse_items', 'snags', 'risks', 'issues', 'invoices', 'linked', 'knowledge', 'wiki'] as const;
/** Registers that get their own group (so their hits are not crowded out by the others); the generic `registers` group leaves them out. */
const OWN_GROUP_REGISTERS = ['risks', 'issues', 'invoices'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  region_id: number | null;
  href: string;
  match_ranges: [number, number][];
  /** Documents only: where the words were found inside the file contents (item 12), else null. */
  snippet?: string | null;
}
export interface SearchGroup {
  type: SearchType;
  total: number;
  truncated: boolean;
  items: SearchHit[];
  /** 0.15.865 (N-090): true when nothing matched exactly and the group answered with the typo-tolerant trigram match instead. */
  fuzzy: boolean;
}

const siteIdsSchema = z.object({ ids: z.array(z.string().max(40)).min(1).max(500) }).strict();

/** LIKE pattern for a normalised term: the wildcards of the term are escaped, the search is a substring match. */
const likeAll = (norm: string): string => `%${norm.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** FT2-15: paging and the optional region filter of one search call. */
interface Scope { offset: number; region: number | null }

/** A row of one group's query: `total` is the count of every visible match (window count), the rest is the hit. */
interface Row {
  id: string;
  title: string | null;
  subtitle: string | null;
  region_id: number | null;
  href?: string;
  snippet?: string | null;
  total: number;
}

/**
 * Global search (plan F4, contract 0.15.19). Read only. Each group checks its own module and regions with the database resolvers
 * (the same as the list screens) and row-level security still applies beneath. A group the caller cannot read is left out, never 403.
 */
@Injectable()
export class SearchService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly limiter: RateLimiter, private readonly syslog: SyslogService) {}

  /** 0913 (S-3): the per-user search rate limit, shared by search and site-id lookup. */
  private async rateLimit(auth: AuthContext): Promise<void> {
  const perMinute = opsLimit('rate.search_per_minute'); // 0913 (S-3)
  if (perMinute > 0) {
    const wait = await this.limiter.hit(`search:${auth.user.id}`, perMinute);
    if (wait > 0) {
    await this.syslog.write('warn', 'search_rate_limited', { limit: perMinute }, auth.user.id);
    throw new ProblemException(429, 'rate_limited', { detail: 'Too many searches were run in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
    }
  }
  }

  async search(auth: AuthContext, q: Query): Promise<{ q: string; groups: SearchGroup[]; page_size: number; offset: number; show_snippets: boolean }> {
    await this.rateLimit(auth);
    const text = (oneParam(q, 'q') ?? '').trim();
    if (text.length < 2 || text.length > 100) {
      throw problems.validation([{ path: '/q', code: 'invalid', message: 'q is 2 to 100 characters.' }]);
    }
    const types = this.typeList(q);
    // FT2-15: one group may be read in pages of up to 50 (the unified query screen); several groups keep the 10 of the palette.
    const maxLimit = types.length === 1 ? 50 : 10;
    const limit = Number(oneParam(q, 'limit') ?? '5');
    if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
      throw problems.validation([{ path: '/limit', code: 'invalid', message: `limit is 1 to ${maxLimit}.` }]);
    }
    const offset = Number(oneParam(q, 'offset') ?? '0');
    if (!Number.isInteger(offset) || offset < 0 || offset > 5000 || (offset > 0 && types.length !== 1)) {
      throw problems.validation([{ path: '/offset', code: 'invalid', message: 'offset is 0 to 5000 and needs exactly one group in types.' }]);
    }
    const regionRaw = oneParam(q, 'region_id');
    if (regionRaw !== undefined && regionRaw !== '' && !/^[0-9]{1,6}$/.test(regionRaw)) {
      throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    }
    const sc: Scope = { offset, region: regionRaw ? Number(regionRaw) : null };
    const pageRows = await this.db.tx.$queryRaw<{ j: { items: { key: string; value: unknown }[] } }[]>(Prisma.sql`SELECT system_values_json('unified_query') AS j`);
    const pv = pageRows[0]?.j?.items?.find((i) => i.key === 'unified_query.page_size')?.value;
    const pageSize = typeof pv === 'number' && pv >= 10 && pv <= 50 ? pv : 25;
    const sv = pageRows[0]?.j?.items?.find((i) => i.key === 'unified_query.show_snippets')?.value;
    const showSnippets = sv !== false;
    const [norm] = await this.db.tx.$queryRaw<{ n: string }[]>`SELECT search_norm(${text}) AS n`;
    const groups: SearchGroup[] = [];
    if (!norm?.n) return { q: text, groups, page_size: pageSize, offset, show_snippets: showSnippets };
    const pattern = likeAll(norm.n);
    for (const type of types) {
      let rows = await this.rowsFor(auth, type, pattern, limit, sc);
      if (rows === null) continue; // the caller cannot read this group
      // 0.15.865 (N-090): no exact hit -> the typo-tolerant trigram match (the GIN indexes of 0099/0255), marked fuzzy
      let fuzzy = false;
      if (rows.length === 0 && offset === 0) {
        rows = await this.fuzzyRowsFor(auth, type, norm.n, limit, sc);
        fuzzy = rows.length > 0;
      }
      const total = rows[0]?.total ?? 0;
      groups.push({
        type,
        total,
        truncated: total > offset + rows.length,
        fuzzy,
        items: rows.map((r) => {
          const title = r.title ?? '';
          return {
            id: r.id,
            title,
            subtitle: r.subtitle,
            region_id: r.region_id,
            href: r.href ?? '/',
            match_ranges: matchRanges(title, text),
            ...(type === 'documents' ? { snippet: r.snippet ?? null } : {}),
          };
        }),
      });
    }
    return { q: text, groups, page_size: pageSize, offset, show_snippets: showSnippets };
  }

  /** Many Site IDs at once: the sites found (in the caller's reach) and the IDs not found, in input order. */
  async lookupSiteIds(auth: AuthContext, body: unknown): Promise<{ found: unknown[]; not_found: string[] }> {
    await this.rateLimit(auth);

    const input = parse(siteIdsSchema, body);
    const tokens: string[] = [];
    for (const raw of input.ids) {
      const t = raw.trim();
      if (t && !tokens.some((x) => x.toUpperCase() === t.toUpperCase())) tokens.push(t);
    }
    const keys = tokens.map((t) => t.toUpperCase());
    const regions = await this.regs({ offset: 0, region: null }, 'sites', 'view');
    const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
    const rows = regions !== null && regions.length === 0 ? [] : await this.db.tx.$queryRaw<
      { id: string; site_code: string; name: string; region_id: number }[]
    >(Prisma.sql`SELECT s.id::text AS id, s.site_code, s.name, s.region_id FROM sites s
      WHERE s.is_active AND upper(s.site_code) = ANY(${keys}::text[]) ${reach}`);
    const bySite = new Map(rows.map((r) => [r.site_code.toUpperCase(), r]));
    const found = tokens.filter((t) => bySite.has(t.toUpperCase())).map((t) => {
      const r = bySite.get(t.toUpperCase())!;
      return { id: r.id, site_code: r.site_code, name: r.name, region_id: r.region_id, href: `/sites/${r.id}` };
    });
    const not_found = tokens.filter((t) => !bySite.has(t.toUpperCase()));
    return { found, not_found };
  }

  /** The regions a module may be read in, narrowed to the one region of a filtered call (empty list when the caller may not read that region). */
  private async regs(sc: Scope, module: string, action: Parameters<AccessService['regions']>[1]): Promise<number[] | null> {
    const own = await this.access.regions(module, action);
    if (sc.region === null) return own;
    if (own === null) return [sc.region];
    return own.includes(sc.region) ? [sc.region] : [];
  }

  private typeList(q: Query): SearchType[] {
    const raw = q['types'];
    const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw])
      .flatMap((v) => String(v).split(','))
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) return [...SEARCH_TYPES];
    const bad = values.find((v) => !(SEARCH_TYPES as readonly string[]).includes(v));
    if (bad) throw problems.validation([{ path: '/types', code: 'invalid', message: 'Unknown search group.' }]);
    return [...new Set(values)] as SearchType[];
  }

  /**
   * 0.15.865 (N-090): the typo-tolerant fallback of a group, run only when the exact substring search found nothing. Same visibility
   * rules as rowsFor; the trigram GIN indexes of 0099 (names) and 0255 (document contents) serve the match, so only the indexed
   * groups take part (tasks, warehouse items and snags keep the exact search only).
   */
  private async fuzzyRowsFor(auth: AuthContext, type: SearchType, norm: string, limit: number, sc: Scope): Promise<Row[]> {
    const tx = this.db.tx;
    if (type === 'sites') {
      const regions = await this.regs(sc, 'sites', 'view');
      if (regions !== null && regions.length === 0) return [];
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT s.id::text AS id, s.site_code || ' - ' || s.name || coalesce(' - ' || nullif(s.name_ar, ''), '') AS title, NULL::text AS subtitle, s.region_id,
          concat('/sites/', s.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM sites s WHERE s.is_active AND search_sites_text(s.site_code, s.owner_site_id, s.name, s.name_ar) % ${norm} ${reach}
        ORDER BY similarity(search_sites_text(s.site_code, s.owner_site_id, s.name, s.name_ar), ${norm}) DESC, s.site_code LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'registers') {
      const defs = await tx.$queryRaw<{ register_key: string; module_key: string }[]>(
        Prisma.sql`SELECT register_key, module_key FROM register_definitions WHERE is_active`);
      const clauses: Prisma.Sql[] = [];
      for (const d of defs) {
        const regions = await this.regs(sc, d.module_key, 'view');
        if (regions !== null && regions.length === 0) continue;
        clauses.push(regions === null
          ? Prisma.sql`r.register_key = ${d.register_key}`
          : Prisma.sql`(r.register_key = ${d.register_key} AND (r.is_global OR r.region_id = ANY(${regions}::int[])))`);
      }
      if (clauses.length === 0) return [];
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT r.id::text AS id,
          coalesce(nullif(r.data ->> 'title', ''), nullif(r.data ->> 'name', ''), r.record_type, rd.name_en) AS title,
          rd.name_en AS subtitle, r.region_id, '/registers/' || r.register_key AS href, (COUNT(*) OVER())::int AS total
        FROM register_records r JOIN register_definitions rd ON rd.register_key = r.register_key
        WHERE r.is_current AND r.voided_at IS NULL AND search_register_text(r.register_key, r.record_type, r.data) % ${norm} AND (${Prisma.join(clauses, ' OR ')})
          AND r.register_key <> ALL(${[...OWN_GROUP_REGISTERS]}::text[])
        ORDER BY similarity(search_register_text(r.register_key, r.record_type, r.data), ${norm}) DESC, title LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'documents') {
      const regions = await this.regs(sc, 'sites', 'view');
      if (regions !== null && regions.length === 0) return [];
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
      const docRegions = await this.regs(sc, 'sites.documents', 'view');
      const contentOk = docRegions === null || docRegions.length > 0;
      const contentReach = docRegions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${docRegions}::int[])`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT f.id::text AS id, f.original_name AS title, s.site_code AS subtitle, s.region_id,
          concat('/sites/', s.id::text) AS href, (COUNT(*) OVER())::int AS total,
          CASE WHEN dt.file_id IS NULL OR search_document_text(f.original_name) % ${norm} THEN NULL
            ELSE '...' || left(dt.text_norm, 120) || '...' END AS snippet
        FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id JOIN sites s ON s.id = sl.site_id
        LEFT JOIN document_texts dt ON ${contentOk} AND dt.file_id = f.id AND dt.status IN ('done', 'ocr') AND sl.register_key IS NULL ${contentReach} AND dt.text_norm % ${norm}
        WHERE f.is_current AND s.is_active AND (search_document_text(f.original_name) % ${norm} OR dt.file_id IS NOT NULL) ${reach}
        ORDER BY greatest(similarity(search_document_text(f.original_name), ${norm}), coalesce(similarity(dt.text_norm, ${norm}), 0)) DESC, f.original_name LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'meetings') {
      const regions = await this.regs(sc, 'meetings', 'view');
      if (regions !== null && regions.length === 0) return [];
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND (m.is_global OR m.region_id = ANY(${regions}::int[]))`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT m.id::text AS id, m.title, to_char(m.meeting_date, 'YYYY-MM-DD') AS subtitle,
          m.region_id, '/registers/meetings' AS href, (COUNT(*) OVER())::int AS total
        FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id AS id, r.site_id, r.region_id, r.is_global, r.id AS register_record_id, r.data ->> 'title' AS title, NULLIF(r.data ->> 'meeting_date', '')::date AS meeting_date, r.data FROM register_records r WHERE r.register_key = 'meetings' AND r.state = 'approved' ORDER BY r.entity_id, r.version_no DESC) m WHERE search_meeting_text(m.title) % ${norm} ${reach}
        ORDER BY similarity(search_meeting_text(m.title), ${norm}) DESC, m.meeting_date DESC LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'people') {
      if (sc.region !== null || !(await this.access.hasGrant(auth, 'admin.users', 'view'))) return [];
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT u.id::text AS id, u.display_name AS title, u.email AS subtitle, NULL::int AS region_id,
          concat('/admin/users/', u.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM users u WHERE u.deleted_at IS NULL AND u.purged_at IS NULL AND search_user_text(u.display_name, u.email, u.employee_id) % ${norm}
        ORDER BY similarity(search_user_text(u.display_name, u.email, u.employee_id), ${norm}) DESC, u.display_name LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'contractors') {
      if (sc.region !== null || !(await this.access.hasGrant(auth, 'contractors', 'view'))) return [];
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT e.id::text AS id, e.name AS title, e.type::text AS subtitle, NULL::int AS region_id,
          '/registers/contractors' AS href, (COUNT(*) OVER())::int AS total
        FROM external_parties e WHERE e.is_active AND search_party_text(e.name, e.contract_ref) % ${norm}
        ORDER BY similarity(search_party_text(e.name, e.contract_ref), ${norm}) DESC, e.name LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    return []; // tasks, warehouse_items, snags, knowledge, wiki: no trigram index, exact search only
  }
  /** The OR-clauses that say which register records the caller may read (module right and region, per register), or null when none; `alias` is the table alias. */
  private async registerReach(only: string | null, alias = 'r', sc: Scope = { offset: 0, region: null }): Promise<Prisma.Sql[] | null> {
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(
      Prisma.sql`SELECT register_key, module_key FROM register_definitions WHERE is_active`);
    const col = (c: string) => Prisma.raw(`${alias}.${c}`);
    const clauses: Prisma.Sql[] = [];
    for (const d of defs) {
      if (only && d.register_key !== only) continue;
      const regions = await this.regs(sc, d.module_key, 'view');
      if (regions !== null && regions.length === 0) continue;
      clauses.push(regions === null
        ? Prisma.sql`${col('register_key')} = ${d.register_key}`
        : Prisma.sql`(${col('register_key')} = ${d.register_key} AND (${col('is_global')} OR ${col('region_id')} = ANY(${regions}::int[])))`);
    }
    return clauses.length === 0 ? null : clauses;
  }

  /** The rows of one group, or null when the caller may not read it. */
  private async rowsFor(auth: AuthContext, type: SearchType, pattern: string, limit: number, sc: Scope): Promise<Row[] | null> {
    const tx = this.db.tx;
    if (type === 'sites') {
      const regions = await this.regs(sc, 'sites', 'view');
      if (regions !== null && regions.length === 0) return null;
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT s.id::text AS id, s.site_code || ' - ' || s.name || coalesce(' - ' || nullif(s.name_ar, ''), '') AS title, NULL::text AS subtitle, s.region_id,
          concat('/sites/', s.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM sites s WHERE s.is_active AND search_sites_text(s.site_code, s.owner_site_id, s.name, s.name_ar) LIKE ${pattern} ${reach}
        ORDER BY s.site_code LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'registers' || (OWN_GROUP_REGISTERS as readonly string[]).includes(type)) {
      const only = type === 'registers' ? null : type;
      const clauses = await this.registerReach(only, 'r', sc);
      if (clauses === null) return null;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT r.id::text AS id,
          coalesce(nullif(r.data ->> 'title', ''), nullif(r.data ->> 'name', ''), r.record_type, rd.name_en) AS title,
          rd.name_en AS subtitle, r.region_id, '/registers/' || r.register_key || '?record=' || r.id::text AS href, (COUNT(*) OVER())::int AS total
        FROM register_records r JOIN register_definitions rd ON rd.register_key = r.register_key
        WHERE r.is_current AND r.voided_at IS NULL AND search_register_text(r.register_key, r.record_type, r.data) LIKE ${pattern} AND (${Prisma.join(clauses, ' OR ')})
          ${only ? Prisma.empty : Prisma.sql`AND r.register_key <> ALL(${[...OWN_GROUP_REGISTERS]}::text[])`}
        ORDER BY title LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'knowledge') {
      // Knowledge Base pages (2732): what the signed-in user may read is decided in the database (kb_can_read: module on, published, audience; editors also drafts).
      // No region (kb_search_rows answers region_id NULL), so a region filter leaves the group out, like wiki; paging stays inside the function's 50 cap.
      if (sc.region !== null) return null;
      const rows = await tx.$queryRaw<Row[]>(Prisma.sql`SELECT id, title, subtitle, region_id, href, total FROM kb_search_rows(${pattern}, ${Math.min(limit + sc.offset, 50)}::int) LIMIT ${limit} OFFSET ${sc.offset}`);
      return rows.length === 0 && sc.offset === 0 ? null : rows;
    }
    if (type === 'linked') {
      // Link-aware search: records that point (through a Settings > Register links field, D60) at a record whose own text matches. Both ends must be readable
      // by the caller (module right and region), so a hidden record never shows up through its neighbour.
      const clauses = await this.registerReach(null, 'r', sc);
      if (clauses === null) return null;
      const targetClauses = await this.registerReach(null, 'tg', sc);
      if (targetClauses === null) return null;
      const match = Prisma.sql`SELECT tg.id, tg.register_key, tg.record_type, tg.data, td.name_en AS target_name
          FROM register_links l
          JOIN register_records tg ON tg.register_key = l.target_register AND (tg.entity_id::text = r.data ->> l.field_code OR tg.id::text = r.data ->> l.field_code) AND tg.is_current AND tg.voided_at IS NULL
          JOIN register_definitions td ON td.register_key = tg.register_key
          WHERE l.is_active AND l.register_key = r.register_key AND tg.id <> r.id
            AND search_register_text(tg.register_key, tg.record_type, tg.data) LIKE ${pattern}
            AND (${Prisma.join(targetClauses, ' OR ')})`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT r.id::text AS id,
          coalesce(nullif(r.data ->> 'title', ''), nullif(r.data ->> 'name', ''), r.record_type, rd.name_en) AS title,
          rd.name_en || ' > ' || (SELECT m.target_name || ': ' || coalesce(nullif(m.data ->> 'title', ''), nullif(m.data ->> 'name', ''), m.record_type, '') FROM (${match}) m LIMIT 1) AS subtitle,
          r.region_id, '/registers/' || r.register_key || '?record=' || r.id::text AS href, (COUNT(*) OVER())::int AS total
        FROM register_records r JOIN register_definitions rd ON rd.register_key = r.register_key
        WHERE r.is_current AND r.voided_at IS NULL
          AND search_register_text(r.register_key, r.record_type, r.data) NOT LIKE ${pattern}
          AND (${Prisma.join(clauses, ' OR ')}) AND EXISTS (${match})
        ORDER BY title LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'wiki') {
      // Wiki pages (TEST2-34): the same read rule as the Wiki screen itself - the Library view right,
      // the Pages switch on, active pages only; row-level security on wiki_pages still applies beneath.
      // A caller without the right gets no group at all, never a 403 and never a title.
      if (sc.region !== null || !(await this.access.hasGrant(auth, 'library', 'view'))) return null;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT w.id::text AS id, w.title, w.team AS subtitle, NULL::int AS region_id,
          concat('/wiki/', w.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM public.wiki_pages w
        WHERE w.is_active
          AND coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'wiki.pages'), true)
          AND search_norm(w.title || ' ' || w.team || ' ' || w.body_text) LIKE ${pattern}
        ORDER BY w.team, w.title LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'documents') {
      const regions = await this.regs(sc, 'sites', 'view');
      if (regions !== null && regions.length === 0) return null;
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
      // Content is more sensitive than a file name: it needs the documents view right (sites.documents) in the file's region, and only site documents (no register slot) are searched.
      const docRegions = await this.regs(sc, 'sites.documents', 'view');
      const contentOk = docRegions === null || docRegions.length > 0;
      const contentReach = docRegions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${docRegions}::int[])`;
      const norm = pattern.slice(1, -1).replace(/\\([\\%_])/g, '$1');
      // Item 12: a file matches by its name or by its extracted text (document_texts, row level security like document_files). The same region reach applies.
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT f.id::text AS id, f.original_name AS title, s.site_code AS subtitle, s.region_id,
          concat('/sites/', s.id::text) AS href, (COUNT(*) OVER())::int AS total,
          CASE WHEN search_document_text(f.original_name) LIKE ${pattern} OR dt.file_id IS NULL THEN NULL
            ELSE '...' || substr(dt.text_norm, greatest(1, strpos(dt.text_norm, ${norm}) - 40), 120) || '...' END AS snippet
        FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id JOIN sites s ON s.id = sl.site_id
        LEFT JOIN document_texts dt ON ${contentOk} AND dt.file_id = f.id AND dt.status = 'done' AND sl.register_key IS NULL ${contentReach} AND dt.text_norm LIKE ${pattern}
        WHERE f.is_current AND s.is_active AND (search_document_text(f.original_name) LIKE ${pattern} OR dt.file_id IS NOT NULL) ${reach}
        ORDER BY f.original_name LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'meetings') {
      const regions = await this.regs(sc, 'meetings', 'view');
      if (regions !== null && regions.length === 0) return null;
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND (m.is_global OR m.region_id = ANY(${regions}::int[]))`;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT m.id::text AS id, m.title, to_char(m.meeting_date, 'YYYY-MM-DD') AS subtitle,
          m.region_id, '/registers/meetings' AS href, (COUNT(*) OVER())::int AS total
        FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id AS id, r.site_id, r.region_id, r.is_global, r.id AS register_record_id, r.data ->> 'title' AS title, NULLIF(r.data ->> 'meeting_date', '')::date AS meeting_date, r.data FROM register_records r WHERE r.register_key = 'meetings' AND r.state = 'approved' ORDER BY r.entity_id, r.version_no DESC) m WHERE search_meeting_text(m.title) LIKE ${pattern} ${reach}
        ORDER BY m.meeting_date DESC LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'people') {
      if (sc.region !== null || !(await this.access.hasGrant(auth, 'admin.users', 'view'))) return null;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT u.id::text AS id, u.display_name AS title, u.email AS subtitle, NULL::int AS region_id,
          concat('/admin/users/', u.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM users u WHERE u.deleted_at IS NULL AND u.purged_at IS NULL AND search_user_text(u.display_name, u.email, u.employee_id) LIKE ${pattern}
        ORDER BY u.display_name LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'tasks') {
      // Tasks of the sites the caller may view (the Site Register right and region, as the task grid); row-level security applies beneath.
      const regions = await this.regs(sc, 'sites', 'view');
      if (regions !== null && regions.length === 0) return null;
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
      // The text is normalised once per task definition and once per site (search_norm works character by character, so the parts joined by a space
      // give the same text as the whole), not once per task instance: with 1000 sites and 63 definitions that is 1063 calls instead of 63000.
      return tx.$queryRaw<Row[]>(Prisma.sql`WITH d AS MATERIALIZED (
          SELECT id, code, name_en, sort_order, search_norm(code || ' ' || name_en || ' ' || coalesce(name_ar, '')) AS nt FROM task_definitions WHERE is_active),
        s AS MATERIALIZED (
          SELECT s.id, s.site_code, s.name, s.region_id, search_norm(s.site_code) AS nc FROM sites s WHERE s.is_active ${reach})
        SELECT t.id::text AS id, d.code || ' - ' || d.name_en AS title, s.site_code || ' - ' || s.name AS subtitle, s.region_id,
          concat('/sites/', s.id::text, '?task=', t.id::text) AS href, (COUNT(*) OVER())::int AS total
        FROM task_instances t JOIN d ON d.id = t.task_def_id JOIN s ON s.id = t.site_id
        WHERE d.nt || ' ' || s.nc LIKE ${pattern}
        ORDER BY s.site_code, d.sort_order LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'warehouse_items') {
      // Read only; the Warehouse module view is the same right as GET /warehouse/items. Items are global (no region).
      if (sc.region !== null || !(await this.access.hasGrant(auth, 'warehouse', 'view'))) return null;
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT i.id::text AS id, i.item_code || ' - ' || i.name AS title, i.item_group AS subtitle, NULL::int AS region_id,
          '/warehouse' AS href, (COUNT(*) OVER())::int AS total
        FROM warehouse_items i
        WHERE i.is_active AND search_norm(i.item_code || ' ' || i.name || ' ' || coalesce(i.name_ar, '') || ' ' || i.item_group) LIKE ${pattern}
        ORDER BY i.item_code COLLATE "C" LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    if (type === 'snags') {
      // QC snags: the Quality module in the snag's region and the Site Register right of the site's region (the same two checks as the snag list and photo download).
      // The hit opens the Snags section of the site page. Text: type code and names, description, severity, scope, status and the site.
      const sitesR = await this.regs(sc, 'sites', 'view');
      const qualityR = await this.regs(sc, 'quality', 'view');
      if ((sitesR !== null && sitesR.length === 0) || (qualityR !== null && qualityR.length === 0)) return null;
      const reach = [sitesR, qualityR].filter((r): r is number[] => r !== null).map((r) => Prisma.sql`AND sg.region_id = ANY(${r}::int[])`);
      return tx.$queryRaw<Row[]>(Prisma.sql`SELECT sg.id::text AS id, st.code || ' - ' || st.name_en || ' - ' || left(sg.description, 80) AS title,
          si.site_code || ' - ' || sg.status::text AS subtitle, sg.region_id, concat('/sites/', sg.site_id::text, '?tab=snags') AS href, (COUNT(*) OVER())::int AS total
        FROM snags sg JOIN snag_types st ON st.id = sg.snag_type_id JOIN sites si ON si.id = sg.site_id
        WHERE si.is_active AND search_norm(st.code || ' ' || st.name_en || ' ' || coalesce(st.name_ar, '') || ' ' || sg.description || ' ' || coalesce(sg.severity, '') || ' ' || sg.scope || ' ' || sg.status::text || ' ' || si.site_code) LIKE ${pattern}
          ${reach.length ? Prisma.join(reach, ' ') : Prisma.empty}
        ORDER BY sg.raised_at DESC, sg.id LIMIT ${limit} OFFSET ${sc.offset}`);
    }
    // contractors
    if (sc.region !== null || !(await this.access.hasGrant(auth, 'contractors', 'view'))) return null;
    return tx.$queryRaw<Row[]>(Prisma.sql`SELECT e.id::text AS id, e.name AS title, e.type::text AS subtitle, NULL::int AS region_id,
        '/registers/contractors' AS href, (COUNT(*) OVER())::int AS total
      FROM external_parties e WHERE e.is_active AND search_party_text(e.name, e.contract_ref) LIKE ${pattern}
      ORDER BY e.name LIMIT ${limit} OFFSET ${sc.offset}`);
  }
}
