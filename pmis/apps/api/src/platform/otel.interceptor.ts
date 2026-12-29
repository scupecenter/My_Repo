import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, from, lastValueFrom } from 'rxjs';
import type { Request, Response } from 'express';
import { routeTemplate } from '../common/api-perf';
import { ObservabilityService } from './observability.service';
import { currentTrace, formatTraceparent, parseTraceparent, withSpan } from '../common/otel-trace';

/**
 * Item 79 request span: the outermost interceptor, so the trace covers the
 * whole request including its transaction, the api-perf measurement inside
 * it, every database call (child spans from the instrumented transaction),
 * any durable job enqueued (context carried in the payload) and any
 * connector send. Incoming W3C `traceparent` is continued; the response
 * carries `traceparent` + `x-trace-id` beside the existing `x-request-id`,
 * and the span links that request_id. With the feature flag OFF this is an
 * exact pass-through: no span, no header, no metric.
 */
@Injectable()
export class OtelInterceptor implements NestInterceptor {
  constructor(private readonly observability: ObservabilityService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { id?: string; route?: { path?: string } }>();
    const res = http.getResponse<Response>();
    return from(this.run(req, res, next));
  }

  private async run(
    req: Request & { id?: string; route?: { path?: string } },
    res: Response,
    next: CallHandler,
  ): Promise<unknown> {
    const cfg = this.observability.settings();
    if (!cfg.enabled) return lastValueFrom(next.handle(), { defaultValue: undefined });
    const route = routeTemplate(req.route?.path, req.path || req.url || '/');
    const method = req.method.toUpperCase().slice(0, 10);
    const remoteParent = cfg.correlation.propagate_traceparent
      ? parseTraceparent(req.header('traceparent'))
      : null;
    return withSpan(`HTTP ${method} ${route}`, {
      kind: 'server',
      remoteParent,
      requestId: cfg.correlation.link_request_id ? (req.id ?? null) : null,
      links: req.id ? [{ kind: 'request', id: req.id }] : [],
      red: `http ${method} ${route}`,
      attributes: {
        'http.request.method': method,
        'http.route': route,
        ...(req.id ? { 'app.request_id': req.id } : {}),
      },
    }, async (span) => {
      const trace = currentTrace();
      if (trace && cfg.correlation.propagate_traceparent) {
        res.setHeader('traceparent', formatTraceparent(trace.traceId, trace.spanId, trace.sampled));
        res.setHeader('x-trace-id', trace.traceId);
      }
      try {
        const out = await lastValueFrom(next.handle(), { defaultValue: undefined });
        const status = res.statusCode || 200;
        span.setAttribute('http.response.status_code', status);
        if (status >= 500) span.setStatus('error');
        return out;
      } catch (e) {
        span.setStatus('error');
        throw e;
      }
    });
  }
}
