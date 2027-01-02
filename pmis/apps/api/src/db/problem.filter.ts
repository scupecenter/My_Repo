import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, Optional } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { Request, Response } from 'express';
import { mapDbError } from '../common/db-errors';
import { PROBLEM_BASE, ProblemException, problemTitle, ErrorCode } from '../common/problem';
import { redactPathForLog, redactString } from '../common/redact';
import { SyslogService } from './syslog.service';

interface BodyParserError { status?: number; statusCode?: number; type?: string }

/** Every error leaves the API as application/problem+json with type, title, status, code and request_id. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('Problem');

  constructor(@Optional() private readonly syslog?: SyslogService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request & { id?: string; auth?: { user: { id: string } } }>();
    const requestId = req.id ?? String(res.getHeader('X-Request-Id') ?? '');

    let problem: ProblemException;
    if (exception instanceof ProblemException) {
      problem = exception;
    } else {
      const mapped = mapDbError(exception);
      if (mapped) {
        problem = mapped;
      } else if (exception instanceof HttpException) {
        problem = this.fromHttp(exception);
      } else if (this.isBodyParserError(exception)) {
        const status = (exception as BodyParserError).status ?? (exception as BodyParserError).statusCode ?? 400;
        problem = status === 413
          ? new ProblemException(413, 'validation_failed', { detail: 'The request body is too large.' })
          : new ProblemException(400, 'validation_failed', { detail: 'The request body is not valid JSON.' });
      } else {
        problem = new ProblemException(500, 'internal_error', { detail: 'Something went wrong. Quote the request id to the administrator.' });
        this.logUnexpected(exception, requestId, req);
      }
    }

    const status = problem.getStatus();
    const body: Record<string, unknown> = {
      type: `${PROBLEM_BASE}${problem.code}`,
      title: problemTitle(problem.code),
      status,
      code: problem.code,
      request_id: requestId,
    };
    if (problem.opts.detail) body.detail = problem.opts.detail;
    body.instance = redactPathForLog(req.originalUrl);
    if (problem.opts.errors && problem.opts.errors.length > 0) body.errors = problem.opts.errors;
    if (problem.opts.step_up_method) body.step_up_method = problem.opts.step_up_method;
    if (problem.opts.extra) Object.assign(body, problem.opts.extra);

    for (const [k, v] of Object.entries(problem.opts.headers ?? {})) res.setHeader(k, v);
    // RFC 9110: a 401 carries the challenge, so API, OData and BI clients know to send a bearer token.
    if (status === 401 && !res.hasHeader('WWW-Authenticate')) res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(status).type('application/problem+json').send(JSON.stringify(body));
  }

  private fromHttp(e: HttpException): ProblemException {
    const status = e.getStatus();
    if (status === 404) return new ProblemException(404, 'not_found', { detail: 'No such route.' });
    if (status === 405) {
      // RFC 9110 §15.5.6: a 405 carries Allow. Routing 405s are answered
      // earlier, with the registered methods, by the method-not-allowed
      // middleware in app.factory; a manually thrown one keeps whatever
      // Allow its response declared.
      const response = e.getResponse();
      const declared = typeof response === 'object' && response !== null
        ? (response as Record<string, unknown>).allow ?? (response as Record<string, unknown>).Allow
        : undefined;
      const headers = typeof declared === 'string' && declared.length > 0 ? { Allow: declared } : undefined;
      return new ProblemException(405, 'method_not_allowed', { detail: 'The route exists, but not for this method.', headers });
    }
    if (status === 400) return new ProblemException(400, 'validation_failed', { detail: 'The request is not valid.' });
    if (status === 401) return new ProblemException(401, 'unauthenticated', {});
    if (status === 403) return new ProblemException(403, 'action_forbidden', {});
    if (status === 413) return /file too large/i.test(e.message) ? new ProblemException(413, 'file_too_large', { detail: 'The file is too large.' }) : new ProblemException(413, 'validation_failed', { detail: 'The request body is too large.' });
    if (status === 415) return new ProblemException(415, 'validation_failed', { detail: 'Use Content-Type: application/json.' });
    return new ProblemException(status, (status >= 500 ? 'internal_error' : 'validation_failed') as ErrorCode, {});
  }

  private isBodyParserError(e: unknown): boolean {
    return typeof e === 'object' && e !== null && 'type' in e && typeof (e as BodyParserError).type === 'string' && String((e as BodyParserError).type).startsWith('entity.');
  }

  private logUnexpected(e: unknown, requestId: string, req: Request): void {
    // Never log the request body or headers: they can hold passwords.
    const name = e instanceof Error ? e.name : typeof e;
    const meta = (e as { meta?: { message?: string; driverAdapterError?: { message?: string } } } | null)?.meta;
    const message = (e instanceof Error
      ? e.message.split('\n').find((l) => l.trim()) ?? meta?.driverAdapterError?.message ?? meta?.message
      : String(e)) || name;
    const prismaCode = e instanceof Prisma.PrismaClientKnownRequestError ? ` prisma=${e.code}` : '';
    this.log.error(`${req.method} ${redactPathForLog(req.originalUrl)} request_id=${requestId} ${name}${prismaCode}: ${redactString(message ?? '')}`);
    // The System Log row names the cause an administrator can act on without the service journal (owner request 2026-11-10): for an operating-system
    // error its code, call and path (for example EACCES, mkdir, a folder of the document store), for a database error its Prisma code. The free text
    // of other errors is not stored, as before: it can quote values.
    const ctx: Record<string, unknown> = { name, route: `${req.method} ${req.route?.path ?? ''}` };
    if (e instanceof Prisma.PrismaClientKnownRequestError) ctx.prisma_code = e.code;
    const sys = e as { code?: unknown; syscall?: unknown; path?: unknown };
    if (e instanceof Error && typeof sys.code === 'string' && /^E[A-Z]+$/.test(sys.code)) {
      ctx.code = sys.code;
      if (typeof sys.syscall === 'string') ctx.syscall = sys.syscall.slice(0, 40);
      if (typeof sys.path === 'string') ctx.path = sys.path.slice(0, 300);
    }
    void this.syslog?.write('error', 'unexpected_error', ctx, undefined, requestId);
  }
}
