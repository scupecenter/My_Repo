import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, from, lastValueFrom } from 'rxjs';
import type { Request, Response } from 'express';
import { ApiPerfService } from './api-perf.service';
import { PerfBudgetError } from '../common/api-perf';
import { ProblemException } from '../common/problem';

/**
 * Outermost interceptor (registered before the dashboard-cache invalidator
 * and TxInterceptor): the measurement covers the whole request, including
 * its transaction, and the database calls inside it are counted through
 * the database transaction (the session guard runs before interceptors, so its queries
 * and the transaction-context queries are not counted). A budget breach in
 * enforce mode surfaces as a plain
 * internal error; the violation detail stays in the aggregated alert,
 * never in the answer to the caller.
 */
@Injectable()
export class ApiPerfInterceptor implements NestInterceptor {
  constructor(private readonly perf: ApiPerfService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { route?: { path?: string } }>();
    const res = http.getResponse<Response>();
    return from(this.run(req, res, next));
  }

  private async run(req: Request & { route?: { path?: string } }, res: Response, next: CallHandler): Promise<unknown> {
    try {
      return await this.perf.measure(
        req.method,
        req.route?.path,
        req.path || req.url || '/',
        () => res.statusCode || 200,
        () => lastValueFrom(next.handle(), { defaultValue: undefined }),
      );
    } catch (e) {
      if (e instanceof PerfBudgetError) throw new ProblemException(500, 'internal_error', { detail: 'The request exceeded its query budget.' });
      throw e;
    }
  }
}
