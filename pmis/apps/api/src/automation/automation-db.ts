import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';
import type { AutomationDb } from './automation-adapters';

/** The database port of the adapters: one call to a function of migrations 1169 and 8105, inside the request transaction of the signed-in caller (their rights, their audit). */
export class PrismaAutomationDb implements AutomationDb {
  constructor(private readonly db: DbService) {}

  async call(fn: Parameters<AutomationDb['call']>[0], a: unknown[]): Promise<unknown> {
    let q: Prisma.Sql;
    switch (fn) {
      case 'automation_notify': q = Prisma.sql`SELECT automation_notify(${a[0]}::uuid, ${a[1]}::text, ${a[2]}::text, ${a[3]}::text) AS r`; break;
      case 'automation_set_field': q = Prisma.sql`SELECT automation_set_field(${a[0]}::uuid, ${a[1]}::text, ${a[2]}::jsonb) AS r`; break;
      case 'automation_propose_version': q = Prisma.sql`SELECT automation_propose_version(${a[0]}::uuid, ${a[1]}::uuid) AS r`; break;
      case 'automation_assign': q = Prisma.sql`SELECT automation_assign(${a[0]}::uuid, ${a[1]}::uuid, ${a[2]}::text) AS r`; break;
      case 'automation_transition': q = Prisma.sql`SELECT automation_transition(${a[0]}::uuid, ${a[1]}::text, ${a[2]}::text) AS r`; break;
      case 'automation_create_record': q = Prisma.sql`SELECT automation_create_record(${a[0]}::uuid, ${a[1]}::text, ${a[2]}::jsonb, ${a[3]}::text) AS r`; break;
      case 'automation_webhook_queue': q = Prisma.sql`SELECT automation_webhook_queue(${a[0]}::uuid, ${a[1]}::text, ${a[2]}::jsonb, ${a[3]}::text) AS r`; break;
    }
    await this.db.tx.$executeRaw`SAVEPOINT automation_effect`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(q);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_effect`;
      return rows[0]?.r;
    } catch (e) {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT automation_effect`;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_effect`;   // a failing effect leaves the rest of the request intact; the runner logs it
      throw e;
    }
  }
}
