import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { CallsService } from './calls.service';

// Calls (8064): start / read / token / end for voice, video and group calls in Connect.
@Controller()
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  /** The calls switch and its options; any signed-in user reads it. Declared before :id so "features" is not read as an id. */
  @Get('calls/features')
  features(): Promise<Record<string, unknown>> {
    return this.calls.features();
  }

  /** Start or return the live call of a conversation (direct thread, channel or meeting). */
  @Post('calls')
  @HttpCode(200)
  start(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.calls.start(auth, body);
  }

  /** The live call of one conversation, or null. Declared before :id so "live" is not read as an id. */
  @Get('calls/live')
  liveFor(@Query('kind') kind?: string, @Query('ref_id') ref?: string): Promise<{ id: string | null }> {
    return this.calls.liveFor(kind, ref);
  }

  @Get('calls/:id')
  state(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.calls.state(id);
  }

  /** Mint the room token for the caller: membership proof in the caller's context, the server secret never leaves the service. */
  @Post('calls/:id/token')
  @HttpCode(200)
  token(@Auth() auth: AuthContext, @Param('id') id: string): Promise<{ token: string; url: string; room: string; ttl_seconds: number }> {
    return this.calls.token(auth, id);
  }

  /** Egress recording start/stop (9995691): starter/organizer only, only while recording is on. */
  @Post('calls/:id/egress')
  @HttpCode(200)
  egress(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.calls.egress(auth, id, body);
  }

  /**
   * The signed LiveKit webhook (9995691): no session -- the HS256 JWT
   * signed with the sealed server secret plus the sha256 body claim is
   * the proof, verified in the service before any state is touched.
   */
  @Public()
  @Post('calls/webhook')
  @HttpCode(200)
  webhook(@Headers('authorization') authorization: string | undefined,
          @Req() req: { rawBody?: Buffer }): Promise<Record<string, unknown>> {
    return this.calls.webhook(authorization, req.rawBody);
  }

  @Post('calls/:id/end')
  @HttpCode(204)
  async end(@Param('id') id: string): Promise<void> {
    await this.calls.end(id);
  }
}
