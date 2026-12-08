import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { currenciesPutSchema, currencyRatePostSchema } from './currencies.schema';

interface CurrenciesJson {
  base: string;
  list: { code: string; symbol: string; decimals: number; active: boolean; symbol_after: boolean }[];
  version: number;
  updated_at: string | null;
}

/**
 * Settings review item 19, stage 1 (contract 0.15.2775): the currencies and the base currency, setting `org.currencies`. Every signed-in user reads it (the web app formats money with it);
 * only the System Admin or an all-regions delegate of admin.settings changes it, with a reason, the ETag and the audit (the database decides). Display only: nothing is converted.
 */
@Injectable()
export class CurrenciesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/currencies */
  async get(): Promise<CurrenciesJson> {
    const r = await this.db.tx.$queryRaw<{ j: CurrenciesJson }[]>`SELECT currencies_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/currencies */
  async put(ifMatch: string | undefined, raw: unknown): Promise<CurrenciesJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...body } = parse(currenciesPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CurrenciesJson }[]>(Prisma.sql`
      SELECT admin_save_currencies(${JSON.stringify(body)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/currencies/rates: the newest rates, any signed-in user (stage 3, contract 0.15.2781). */
  async rates(limit?: number) {
    const n = Number.isInteger(limit) && limit! > 0 ? Math.min(limit!, 500) : 100;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT currency_rates_json(${n}::int) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/currencies/rates: adds one manual rate (append-only history, a reason, audited). */
  async addRate(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(currencyRatePostSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_add_currency_rate(${b.rate_date}::date, ${b.from}::text, ${b.to}::text, ${b.rate}::numeric, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
