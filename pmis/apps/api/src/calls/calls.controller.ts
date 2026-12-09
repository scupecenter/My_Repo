import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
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

  @Post('calls/:id/end')
  @HttpCode(204)
  async end(@Param('id') id: string): Promise<void> {
    await this.calls.end(id);
  }
}
