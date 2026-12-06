import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyOrgCurrency } from './org-currency';
import { orgCurrencyPutSchema } from './org-currency.schema';

interface CurrencyJson {
  code: string;
  symbol_position: string;
  default_code: string;
  version: number;
  updated_at: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Settings deep review item 19 (contract 0.15.2779): the organisation currency, setting `org.currency`. Every signed-in user reads it (the web app formats money with it); only the System
 * Admin or an all-regions delegate of admin.settings changes it, with a reason, the ETag and the audit (the database decides). The code reads it through `orgCurrency()`.
 */
@Injectable()
export class OrgCurrencyService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('OrgCurrency');
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the currency outside any request. A failure keeps the previous value. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: CurrencyJson }[]>`SELECT org_currency_json() AS j`;
      if (rows[0]) applyOrgCurrency(rows[0].j.code, rows[0].j.symbol_position);
    } catch (e) {
      this.log.warn(`could not read the organisation currency, keeping the last value: ${(e as Error).message}`);
    }
  }

  /** GET /settings/org-currency */
  async get(): Promise<CurrencyJson> {
    const r = await this.db.tx.$queryRaw<{ j: CurrencyJson }[]>`SELECT org_currency_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/org-currency */
  async put(ifMatch: string | undefined, raw: unknown): Promise<CurrencyJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(orgCurrencyPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CurrencyJson }[]>(Prisma.sql`
      SELECT admin_save_org_currency(${b.code}::text, ${b.symbol_position}::text, ${b.reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return r[0]!.j;
  }
}
