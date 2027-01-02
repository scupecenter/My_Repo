import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthContext } from './auth.types';
import { ProblemException } from '../common/problem';

export const PUBLIC_KEY = 'sham:public';
export const INCOMPLETE_OK_KEY = 'sham:incomplete_ok';
export const EXTERNAL_CALL_KEY = 'sham:external_call';

/** No session needed (sign-in itself). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** The handler calls an external service and needs its answer (an AI provider, Google Maps, a mailbox, an integration):
 * TxInterceptor opens no request transaction for it, so the call never holds a pooled connection. Each database
 * statement of the handler runs in its own short transaction carrying the same signed context (the database service's runDeferred). */
export const ExternalCall = () => SetMetadata(EXTERNAL_CALL_KEY, true);
/** Reachable by a pending account and by an account that must change its password (/auth/*, GET /me, and the blocking announcement pop-up: GET /me/announcements/pending and POST /announcements/{id}/respond). */
export const AllowIncomplete = () => SetMetadata(INCOMPLETE_OK_KEY, true);

export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<{ auth?: AuthContext }>();
  if (!req.auth) throw new ProblemException(401, 'unauthenticated', {});
  return req.auth;
});
