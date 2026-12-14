import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { dispatchFoundation, FOUNDATION_SURFACE, FOUNDATION_WRITE_OPS } from './foundation.dispatch';

const runBody = z
  .object({ op: z.string().trim().min(1).max(64), body: z.record(z.string(), z.unknown()).default({}) })
  .strict();

/**
 * HTTP service for the ai-design48 foundation slice. The caller must hold the
 * existing `ai` module grant (view to read, edit for write operations), so
 * the permission grid and RLS of the request transaction stay in force.
 * No new tables are introduced, hence no new RLS surface.
 */
@Injectable()
export class Design48FoundationService {
  constructor(private readonly access: AccessService) {}

  /** Settings, permissions, operations and out-of-scope for the foundation surface. */
  async surface(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'ai');
    return FOUNDATION_SURFACE;
  }

  /** Run one foundation operation after the module/permission check. */
  async run(auth: AuthContext, body: unknown) {
    const b = parse(runBody, body);
    await this.access.requireModuleView(auth, 'ai');
    if (FOUNDATION_WRITE_OPS.includes(b.op) && !(await this.access.hasGrant(auth, 'ai', 'edit'))) {
      throw new ProblemException(403, 'action_forbidden', { detail: `You need edit on ai for ${b.op}.` });
    }
    try {
      return { op: b.op, result: dispatchFoundation(b.op, b.body) };
    } catch (e) {
      throw new ProblemException(422, 'validation_failed', {
        detail: e instanceof Error ? e.message : 'The request is not valid.',
      });
    }
  }
}
