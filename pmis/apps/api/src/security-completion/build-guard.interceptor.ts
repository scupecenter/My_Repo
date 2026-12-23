import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { ProblemException } from '../common/problem';
import {
  BUILD_LIMITS_DEFAULT, SlidingWindowLimiter, buildDoorOf, limitFor, type BuildLimits,
} from './build-guard';
import { SecurityCompletionService } from './security-completion.service';

/**
 * Rate limit + attempt audit for the mobile build doors (99985). Runs inside
 * the request transaction for the limit decision, but writes the audit row
 * through the service's own connection: a refused exchange rolls its request
 * transaction back, and the record of the refusal must survive it. The
 * source is stored as a hash; no token, OIDC claim or file byte is recorded.
 */
@Injectable()
export class BuildGuardInterceptor implements NestInterceptor {
  private readonly limiter = new SlidingWindowLimiter();
  private cached: { at: number; limits: BuildLimits } | undefined;

  constructor(private readonly svc: SecurityCompletionService) {}

  private async limits(): Promise<BuildLimits> {
    if (this.cached && Date.now() - this.cached.at < 60_000) return this.cached.limits;
    const cfg = await this.svc.buildGuardCfg();
    const num = (k: string, d: number) => (typeof cfg[k] === 'number' && Number.isFinite(cfg[k]) ? (cfg[k] as number) : d);
    const limits: BuildLimits = {
      dispatchPerHour: num('dispatch_per_hour', BUILD_LIMITS_DEFAULT.dispatchPerHour),
      exchangePer15Min: num('exchange_per_15min', BUILD_LIMITS_DEFAULT.exchangePer15Min),
      releasePerHour: num('release_per_hour', BUILD_LIMITS_DEFAULT.releasePerHour),
    };
    this.cached = { at: Date.now(), limits };
    return limits;
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{
      method: string; url: string; ip?: string;
      auth?: { user?: { id?: string } };
      body?: Record<string, unknown>;
      headers?: Record<string, string | string[] | undefined>;
    }>();
    const door = buildDoorOf(req.method ?? '', req.url ?? '');
    if (!door) return next.handle();
    const actorId = req.auth?.user?.id ?? null;
    const sourceHash = createHash('sha256').update(req.ip ?? 'unknown').digest('hex');
    const platformRaw = typeof req.body?.platform === 'string' ? req.body.platform
      : typeof req.headers?.['x-build-platform'] === 'string' ? req.headers['x-build-platform'] : null;
    const platform = platformRaw === 'android' || platformRaw === 'ios' ? platformRaw : null;
    const audit = (outcome: string, reasonCode: string) =>
      this.svc.recordBuildAttempt({ door, platform, outcome, reasonCode, actorId, sourceHash });
    return from(this.limits()).pipe(
      mergeMap((limits) => {
        const { limit, windowMs } = limitFor(door, limits);
        const key = `${door}:${actorId ?? sourceHash}`;
        if (!this.limiter.allow(key, limit, windowMs)) {
          return from(audit('rate_limited', 'rate_limit')).pipe(
            mergeMap(() => throwError(() => new ProblemException(429, 'rate_limited', {
              detail: 'Too many build attempts. Wait, then try again.',
            }))),
          );
        }
        return next.handle().pipe(
          mergeMap((value) => from(audit('ok', 'completed')).pipe(mergeMap(() => from([value])))),
          catchError((err: unknown) => {
            const status = err instanceof ProblemException ? err.getStatus() : 500;
            const outcome = status === 429 ? 'rate_limited' : 'refused';
            return from(audit(outcome, `http_${status}`)).pipe(
              mergeMap(() => throwError(() => err)),
            );
          }),
        );
      }),
    );
  }
}
