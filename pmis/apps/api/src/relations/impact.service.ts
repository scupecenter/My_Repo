import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { P4cService } from '../registers/p4c.service';
import { EntityRelatedService } from './entity-related.service';
import { regionAllows } from './entity-related.rules';
import { fromEntityGroups, fromLinkGroups, summarise, type Impact, type ImpactGroup, type LinkGroup } from './impact.rules';

/**
 * Contract 0.15.1100: the impact view. Read only. What hangs on a site, company, task, snag, document, warehouse item or register record: tasks, documents,
 * snags, movements and the records that name it. It adds nothing of its own to read: entities come from the related reader (0.15.904) and a register record from
 * the link reader (0324) plus the document slots and the task it already points at. Every part is checked with the module view and regions of its own rows, and
 * a part the caller may not read is left out whole, so no id, title or count of it reaches the caller.
 */
@Injectable()
export class ImpactService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly related: EntityRelatedService, private readonly p4c: P4cService) {}

  async entity(auth: AuthContext, kind: string, id: string): Promise<{ kind: string } & Impact> {
    const r = await this.related.related(auth, kind, id);
    return { kind, ...summarise(fromEntityGroups(r.groups)) };
  }

  async record(auth: AuthContext, key: string, id: string): Promise<{ register_key: string } & Impact> {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw problems.validation([{ path: '/register_key', code: 'invalid', message: 'Not a register key.' }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const view = await this.access.requireRegions(key, 'view');
    const anchor = await this.db.tx.$queryRaw<{ region_id: number | null; is_global: boolean | null; task_id: string | null }[]>(
      Prisma.sql`SELECT region_id, is_global, task_id::text AS task_id FROM register_records WHERE register_key = ${key} AND entity_id = ${id}::uuid AND is_current LIMIT 1`);
    if (!anchor[0] || !regionAllows(view, anchor[0].region_id, anchor[0].is_global === true)) throw problems.notFound();
    const linked = await this.p4c.relatedRecords(auth, key, id, { limit: '100' });
    const groups: ImpactGroup[] = fromLinkGroups(linked.groups as LinkGroup[]);
    const sites = await this.access.regions('sites', 'view');
    const docs = await this.db.tx.$queryRaw<{ region_id: number | null; id: string; title: string; state: string; site_id: string | null }[]>(
      Prisma.sql`SELECT x.region_id, x.id::text AS id, coalesce(dt.name_en, x.id::text) AS title, x.status::text AS state, x.site_id::text AS site_id
        FROM document_slots x JOIN document_types dt ON dt.id = x.doc_type_id WHERE x.register_entity_id = ${id}::uuid AND x.register_key = ${key} LIMIT 200`);
    const dOk = docs.filter((d) => regionAllows(sites, d.region_id, false));
    if (dOk.length) groups.push({ group: 'document', register_key: null, direction: null, count: dOk.length, truncated: docs.length >= 200,
      items: dOk.slice(0, 5).map((d) => ({ id: d.id, title: d.title, state: d.state, href: d.site_id ? `/sites/${d.site_id}?doc=${d.id}` : null })) });
    if (anchor[0].task_id) {
      const t = await this.db.tx.$queryRaw<{ region_id: number | null; id: string; title: string; state: string; site_id: string }[]>(
        Prisma.sql`SELECT t.region_id, t.id::text AS id, coalesce(d.code || ' ' || d.name_en, t.id::text) AS title, t.state::text AS state, t.site_id::text AS site_id
          FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id WHERE t.id = ${anchor[0].task_id}::uuid`);
      if (t[0] && regionAllows(sites, t[0].region_id, false)) groups.push({ group: 'task', register_key: null, direction: null, count: 1, truncated: false,
        items: [{ id: t[0].id, title: t[0].title, state: t[0].state, href: `/sites/${t[0].site_id}?task=${t[0].id}` }] });
    }
    return { register_key: key, ...summarise(groups) };
  }
}
