import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ProblemException } from '../common/problem';
import { perspectiveOf, pmoWriteRefused } from './register-perspectives.rules';

/**
 * PMO read-only enforcement for the procurement group (procurement,
 * warehouse, contracts, companies, contractors, tenders, tools), wired as
 * a global guard so no door of the seven domains can be missed: a write
 * request carrying `?perspective=pmo` on /warehouse, /companies or on
 * /registers/{key} of the group is refused with 403 before any handler or
 * database write runs, whatever grants the caller holds. The PMO
 * perspective reads and governs; execution writes go through the PMIS
 * perspective of the same single register door. An unknown perspective
 * value on those doors is a validation error, never a silent pass.
 */
@Injectable()
export class PmoReadOnlyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const perspective = (req.query as Record<string, unknown> | undefined)?.perspective;
    if (perspectiveOf(perspective) === 'invalid' && pmoWriteRefused(req.method, req.path ?? req.url ?? '', 'pmo')) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'perspective is pmo or pmis.',
        errors: [{ path: '/perspective', code: 'invalid', message: 'perspective is pmo or pmis.' }],
      });
    }
    if (pmoWriteRefused(req.method, req.path ?? req.url ?? '', perspective)) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'The PMO perspective is read only. Write through the PMIS perspective of the same register.',
      });
    }
    return true;
  }
}
