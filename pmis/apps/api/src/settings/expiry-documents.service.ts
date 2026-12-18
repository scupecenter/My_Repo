import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbDoorService } from "../platform/db-door";

const putSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    lead_days: z.array(z.number().int().min(0).max(365)).min(1).max(6),
    repeat_days: z.number().int().min(0).max(90),
    types: z.array(z.string().min(1).max(60)).max(200),
    recipients: z.enum(['matrix', 'responsible', 'both']).optional(),
  })
  .strict();

interface DocsJson {
  enabled: boolean;
  lead_days: number[];
  repeat_days: number;
  types: string[];
  recipients: 'matrix' | 'responsible' | 'both';
  type_catalogue: { code: string; name_en: string; name_ar: string | null }[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  can_edit: boolean;
}

/**
 * Migration 1590 (ENG-1): the setting expiry.documents, the in-app notice before the expiry date of approved documents whose type tracks expiry (the RF licence
 * document included). Off by default. Read by every signed-in user; written by a System Admin with reason, step-up and If-Match, audited by the database
 * (admin_save_expiry_documents). The daily job runs doc_expiry_notify.
 */
@Injectable()
export class ExpiryDocumentsService {
  constructor(private readonly door: DbDoorService, private readonly stepUp: StepUpService) {}

  private async dto(j: DocsJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.door.queryRows<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { ...j, updated_by };
  }

  /** GET /settings/expiry/documents */
  async get() {
    const r = await this.door.queryRows<{ j: DocsJson }[]>(Prisma.sql`SELECT expiry_documents_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/expiry/documents */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const { reason, ...b } = parse(putSchema, raw);
    const r = await this.door.queryRows<{ j: DocsJson }[]>(Prisma.sql`
      SELECT admin_save_expiry_documents(${JSON.stringify(b)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
