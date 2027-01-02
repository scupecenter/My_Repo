import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, lastValueFrom } from 'rxjs';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../common/auth.types';
import { ProblemException } from '../common/problem';
import { StepUpService } from './step-up.service';
import { applyContext, contextFromRequest } from '../common/context';
import type { Request } from 'express';
import { EXTERNAL_CALL_KEY } from '../common/decorators';

type Outcome = { ok: true; value: unknown } | { ok: false; error: ProblemException };

/**
 * One transaction per authenticated request. The first statement is app_begin (migration 0069): a signed context naming the user, from which the database
 * derives the regions, admin status and delegation itself, so the database functions and row-level security know who acts.
 * A ProblemException with commit=true (a wrong password that must count toward the lockout) commits first, then is thrown.
 * An @ExternalCall handler (it awaits an external service and needs the answer) opens no transaction at all: the signed
 * context stays ambient and each of its database statements runs in its own short transaction (DbService.runDeferred),
 * so the external call never holds a pooled connection.
 */
@Injectable()
export class TxInterceptor implements NestInterceptor {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const auth = req.auth;
    if (!auth) return next.handle();
    const external = this.reflector.getAllAndOverride<boolean>(EXTERNAL_CALL_KEY, [context.getHandler(), context.getClass()]);
    return from(this.run(req, auth, next, external === true));
  }

  private async run(req: Request, auth: AuthContext, next: CallHandler, external: boolean): Promise<unknown> {
    // Migration 0045: the request context (ip, user agent, request id, session, sign-in method, MFA, step-up, device, via) reaches every audit row.
    const until = await this.stepUp.validUntil(auth);
    const ctx = { ...contextFromRequest(req, auth, until !== null), userId: auth.user.id, stepupUntil: until };
    if (external) {
      // No transaction is open while the external service answers; a
      // commit=true problem needs no special handling because every
      // statement already committed on its own.
      return this.db.runDeferred(ctx, () => lastValueFrom(next.handle(), { defaultValue: undefined }));
    }
    const outcome: Outcome = await this.db.client.$transaction(
      async (tx) => {
        await applyContext(tx, ctx);
        return this.db.runIn(tx, async (): Promise<Outcome> => {
          try {
            return { ok: true, value: await lastValueFrom(next.handle(), { defaultValue: undefined }) };
          } catch (e) {
            if (e instanceof ProblemException && e.commit) return { ok: false, error: e };
            throw e;
          }
        }, ctx);
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }
}
