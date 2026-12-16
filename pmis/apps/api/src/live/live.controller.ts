import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { contextFromRequest } from '../common/context';
import { LiveAccessService } from './live-access.service';
import { LiveEventsService } from './live-events.service';

/** The stream ends after this long and the screen opens a new one: a changed or ended session is then checked again by the normal sign-in guard. */
export const STREAM_MAX_MS = 5 * 60_000;
export const HEARTBEAT_MS = 25_000;

/**
 * GET /live/stream (UX-7): server-sent events with ids only (see LiveEventsService). It sits outside the request transaction (it is long-lived); every
 * event is checked for the person with the same visibility read the record or task screen uses before it is written. Clients send X-PMIS-Live: 1,
 * so an open stream never extends the idle timeout of the session. Nothing here changes data, rights or a setting.
 */
@Controller('live')
export class LiveController {
  constructor(private readonly events: LiveEventsService, private readonly access: LiveAccessService) {}

  @Get('stream')
  stream(@Req() req: Request & { auth?: AuthContext }, @Res() res: Response): void {
    const auth = req.auth;
    if (!auth) throw problems.unauthenticated();
    const ctx = { ...contextFromRequest(req, auth, false), userId: auth.user.id, stepupUntil: null };
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 5000\n\n');
    const end = this.events.subscribe(auth, (ev) => void res.write(`event: change\ndata: ${JSON.stringify(ev)}\n\n`), this.access.probeFor(ctx));
    if (!end) {
      // at the limit of this process: tell the screen to keep its normal refresh and try again later
      res.write('event: full\ndata: {}\n\n');
      res.end();
      return;
    }
    res.write('event: ready\ndata: {}\n\n');
    const beat = setInterval(() => res.write(': hb\n\n'), HEARTBEAT_MS);
    const life = setTimeout(() => { res.write('event: bye\ndata: {}\n\n'); res.end(); }, STREAM_MAX_MS);
    const close = () => { clearInterval(beat); clearTimeout(life); end(); };
    req.on('close', close);
    res.on('error', close);
  }
}
