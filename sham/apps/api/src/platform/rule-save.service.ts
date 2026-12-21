import { Prisma } from '../generated/prisma/client';
import type { ZodTypeAny } from 'zod';
import type { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import type { DbService } from '../db/db.service';

/**
 * The one System-Admin rule save shape (jscpd wave 3): create and
 * update send the whole rule with a reason; update also needs the
 * rule id and If-Match. Each service keeps its schema, its save door
 * and its exact admin detail; automation flows also validate their
 * conditions tree before the save, as they did inline.
 */
export abstract class RuleSaveService<S extends ZodTypeAny> {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    private readonly cfg: {
      schema: S;
      adminDetail: string;
      saveSql: (rule: Record<string, unknown>, reason: string, id: string | null, version: number | null) => Prisma.Sql;
      validate?: (body: { reason: string } & Record<string, unknown>) => Promise<void>;
    },
  ) {}

  protected async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: this.cfg.adminDetail });
  }

  protected requireRuleId(id: string): void {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
  }

  async create(raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    const b = parse(this.cfg.schema, raw) as { reason: string } & Record<string, unknown>;
    if (this.cfg.validate) await this.cfg.validate(b);
    const { reason: r, ...rule } = b;
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(this.cfg.saveSql(rule, r, null, null));
    return out[0]!.j;
  }

  async update(id: string, ifMatch: string | undefined, raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    this.requireRuleId(id);
    const version = parseIfMatch(ifMatch);
    const b = parse(this.cfg.schema, raw) as { reason: string } & Record<string, unknown>;
    if (this.cfg.validate) await this.cfg.validate(b);
    const { reason: r, ...rule } = b;
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(this.cfg.saveSql(rule, r, id, version));
    return out[0]!.j;
  }
}
