import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingReason as reason } from '../platform/rules-setting.service';

// The shape is checked here; the catalogue, the reserved kinds and the duplicates are checked by the database (admin_save_mail_kinds), which answers field errors per index.
const putSchema = z.object({ reason, kinds: z.array(z.string().max(60)).max(100) }).strict();

interface KindsJson {
  kinds: string[];
  unknown_kinds: string[];
  catalogue: { kind: string; recommended: boolean }[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Q441 (migration 0072, contract 0.14.2): the notification kinds that are also sent by mail (setting `mail.notification_kinds`). System Admin only, for the reading
 * and for the writing; the write needs a reason, step-up and If-Match, refuses unknown and reserved kinds, and is audited (admin_save_mail_kinds).
 */
@Injectable()
export class MailKindsService extends RulesSettingService<KindsJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    const requireSystemAdmin = async (): Promise<void> => {
      if (!(await access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the mail notification kinds.' });
    };
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT mail_kinds_json() AS j`,
      saveSql: (b, version) => Prisma.sql`
        SELECT admin_save_mail_kinds(${JSON.stringify(b.kinds)}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ kinds: j.kinds, unknown_kinds: j.unknown_kinds, catalogue: j.catalogue, version: j.version, updated_at: j.updated_at, updated_by }),
      readGuard: requireSystemAdmin,
      writeGuard: async (auth) => { await requireSystemAdmin(); await stepUp.require(auth as AuthContext); },
    });
  }
}
