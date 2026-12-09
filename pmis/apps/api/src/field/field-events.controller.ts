import { Body, Controller, Headers, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { IdempotencyService } from '../common/idempotency.service';
import { problems } from '../common/problem';
import { FieldEventsService } from './field-events.service';

/** GAP2-11 (contract 0.15.3404): queued field events of a site (crew check-in, customer sign-off, completion). */
@Controller()
export class FieldEventsController {
  constructor(private readonly events: FieldEventsService, private readonly idem: IdempotencyService) {}

  @Post('sites/:id/field-events')
  @HttpCode(201)
  async record(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    // A queued event replayed after a lost answer returns the first answer instead of a second event, so the key is required here:
    // an event without it could sync twice.
    if (key === undefined) throw problems.badRequest('The Idempotency-Key header is required: send the queued action id, so a replay after a lost answer returns the first answer.');
    const r = await this.idem.run(auth.user.id, `fieldEvent:${id}`, key, body ?? null, () => this.events.record(auth, id, body));
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }
}
