import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingReason } from '../platform/rules-setting.service';

const kindCfg = z.object({ enabled: z.boolean(), mode: z.enum(['inherit', 'internal_only', 'internal_external']) }).strict();
// the shape is checked here; the kinds, the domains and the modes are checked again by the database (admin_save_mail_policy) with field errors
const putSchema = z.object({
  reason: settingReason,
  enabled: z.boolean(),
  mode: z.enum(['internal_only', 'internal_external']),
  internal_domains: z.array(z.string().trim().toLowerCase().max(253)).max(50),
  kinds: z.record(z.string().max(60), kindCfg),
}).strict();

interface PolicyJson {
  enabled: boolean;
  mode: string;
  internal_domains: string[];
  kinds: Record<string, unknown>;
  catalogue: { kind: string; recommended: boolean }[];
  block_public_sharing: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Migration 0364: the mail policy (setting mail.policy). System Admin only, like the mail kinds; the write needs a reason, step-up and If-Match, and is audited
 * (admin_save_mail_policy). The check itself runs in mail_enqueue_internal, the one door of every mail.
 */
@Injectable()
export class MailPolicyService extends RulesSettingService<PolicyJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    const requireSystemAdmin = async (): Promise<void> => {
      if (!(await access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the mail policy.' });
    };
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT mail_policy_json() AS j`,
      saveSql: (b, version) => Prisma.sql`
        SELECT admin_save_mail_policy(${JSON.stringify({ enabled: b.enabled, mode: b.mode, internal_domains: b.internal_domains, kinds: b.kinds })}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ enabled: j.enabled, mode: j.mode, internal_domains: j.internal_domains, kinds: j.kinds, catalogue: j.catalogue, block_public_sharing: j.block_public_sharing, version: j.version, updated_at: j.updated_at, updated_by }),
      readGuard: requireSystemAdmin,
      writeGuard: async (auth) => { await requireSystemAdmin(); await stepUp.require(auth as AuthContext); },
    });
  }
}
