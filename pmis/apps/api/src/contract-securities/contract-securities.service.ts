import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import {
  contractSecuritySchema, securitiesCheckSchema,
} from './contract-securities.schema';

type Json = Record<string, unknown>;

/**
 * FEAT-14: thin doors over 202612312352_contract_securities. The
 * advance gate, required kinds, expiry letters and release proposal
 * are decided in the definer doors from Settings contracts.securities.
 */
@Injectable()
export class ContractSecuritiesService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.guardedRows<{ j: Json }>(sql);
    return rows[0]!.j;
  }

  async list(auth: AuthContext, contractId: string): Promise<Json> {
    await this.access.requireModuleView(auth, 'contract_lifecycle');
    return this.door(Prisma.sql`
      SELECT contract_securities_json(${parse(uuidSchema, contractId)}::uuid) AS j`);
  }

  async save(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'contract_lifecycle');
    const { reason, ...body } = parse(contractSecuritySchema, raw);
    return this.door(Prisma.sql`
      SELECT contract_security_save(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  async check(auth: AuthContext, contractId: string, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'contract_lifecycle');
    const b = parse(securitiesCheckSchema, raw ?? {});
    return this.door(Prisma.sql`
      SELECT contract_securities_check(${parse(uuidSchema, contractId)}::uuid,
        ${b.purpose ?? 'general'}::text, ${b.amount ?? null}::numeric) AS j`);
  }

  async expiring(auth: AuthContext, days?: string): Promise<Json> {
    await this.access.requireModuleView(auth, 'contract_lifecycle');
    const n = days ? Number.parseInt(days, 10) : 60;
    return this.door(Prisma.sql`
      SELECT contract_securities_expiring_json(${Number.isFinite(n) ? n : 60}::int) AS j`);
  }

  async releasePropose(auth: AuthContext, contractId: string): Promise<Json> {
    await this.access.requireModuleView(auth, 'contract_lifecycle');
    return this.door(Prisma.sql`
      SELECT contract_securities_release_propose(${parse(uuidSchema, contractId)}::uuid) AS j`);
  }
}
