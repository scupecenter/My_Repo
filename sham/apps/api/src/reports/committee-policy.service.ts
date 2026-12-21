import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

const setLinkBody = z.object({ review_status: z.enum(['current', 'needs_review', 'superseded']), note: z.string().min(1).max(500), version: z.number().int(), reason: z.string().min(1).max(500) });

/**
 * The committee policy link report (m209). The committee entity itself is
 * the steering committee (migration 12340, item 11); this report is only the
 * 11-row mapping of #3321 as data, each row with its carrier,
 * its evidence, its carrier state and its proposed owner (the records path
 * that owns the policy). The review workflow notifies the System Admins when
 * a policy changes and the setting says so.
 */
@Injectable()
export class CommitteePolicyService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /reports/committee-policy: the mapping, the summary and the report settings. */
  async report(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ['reports']);
    const j = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT committee_policy_links_json() AS j`);
    // Referral only (item 11): this report stays the policy mapping; the
    // steering committee entity, its quorum/vote and its sole decision file
    // live at /steering-committee (migration 12340, #4050). No second
    // committee, quorum or vote is created here. The admin setting
    // show_steering_link (default on) gates the referral route.
    const showLink = j.show_steering_link !== false;
    return {
      ...j,
      steering_committee: {
        route: showLink ? '/steering-committee' : null,
        decision_place: 'steering_committee_screen',
        referral_only: true,
        // Downstream reader of the one decision reference (decision 429):
        // steering_decisions in the payload carry steering_decisions.decision_ref
        // read in committee_policy_links_json(); nobody mints a second number.
        decision_ref_source: 'steering_decisions.decision_ref',
      },
    };
  }

  /** PATCH /reports/committee-policy/{key}: move one policy through the review workflow. */
  async setLink(auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const body = parse(setLinkBody, raw);
    await this.door.execute(
      Prisma.sql`SELECT committee_policy_link_set(${key}, ${body.review_status}, ${body.note}, ${body.version}, ${body.reason})`,
    );
    return this.report(auth);
  }
}
