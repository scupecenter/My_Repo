import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { AuthContext } from '../auth/auth.types';
import { LiveEventsService } from './live-events.service';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RECORD = new RegExp(`^/api/v1/registers/([a-z0-9_-]{1,60})/records/(${UUID})(?:[/?]|$)`, 'i');
const RECORD_CREATE = /^\/api\/v1\/registers\/([a-z0-9_-]{1,60})\/records\/?(?:\?|$)/i;
const TASK = new RegExp(`^/api/v1/tasks/(${UUID})(?:[/?]|$)`, 'i');

/** What a successful write changed, from its address only: a record or a task (and the id a create returns). Reads and failed writes announce nothing. */
export function liveTarget(method: string, url: string, body: unknown): { kind: 'record' | 'task'; key?: string; id: string } | null {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  const r = RECORD.exec(url);
  if (r) return { kind: 'record', key: r[1]!.toLowerCase(), id: r[2]!.toLowerCase() };
  const t = TASK.exec(url);
  if (t) return { kind: 'task', id: t[1]!.toLowerCase() };
  const c = RECORD_CREATE.exec(url);
  const id = (body as { id?: unknown } | null | undefined)?.id;
  if (c && method === 'POST' && typeof id === 'string' && new RegExp(`^${UUID}$`, 'i').test(id)) return { kind: 'record', key: c[1]!.toLowerCase(), id: id.toLowerCase() };
  return null;
}

/** Registered before TxInterceptor, so it sees the response only after the request's transaction has committed. */
@Injectable()
export class LiveEventsInterceptor implements NestInterceptor {
  constructor(private readonly live: LiveEventsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ method: string; originalUrl?: string; url: string; auth?: AuthContext }>();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next.handle();
    return next.handle().pipe(
      tap((body) => {
        const t = liveTarget(req.method, req.originalUrl ?? req.url, body);
        if (t) this.live.publish({ ...t, by: req.auth?.user.id ?? null });
      }),
    );
  }
}
