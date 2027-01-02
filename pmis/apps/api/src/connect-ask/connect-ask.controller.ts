import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Auth, ExternalCall } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectAskService, type AskMessageDto } from './connect-ask.service';

/** 8080: the Connect Ask surface (threads/panel/share), a consumer of the independent Ask module, which
 * answers through the ask_answer_write door. Per-person and private. */
@Controller('connect/ask')
export class ConnectAskController {
  constructor(private readonly ask: ConnectAskService) {}

  /** The Ask switch, the caps and the module scope, for the top-bar button and the panel (8080). */
  @Get('features')
  features(): Promise<Record<string, unknown>> {
    return this.ask.features();
  }

  /** Queue a question; a missing thread_id opens a new conversation (8080). */
  @ExternalCall()
  @Post('questions')
  @HttpCode(200)
  askQuestion(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.ask.ask(auth, body);
  }

  /** The caller's own Ask conversations (8080). */
  @Get('threads')
  threads(): Promise<unknown[]> {
    return this.ask.threads();
  }

  /** The messages of one of the caller's own conversations (8080). */
  @Get('threads/:id/messages')
  messages(@Auth() auth: AuthContext, @Param('id') id: string): Promise<AskMessageDto[]> {
    return this.ask.messages(auth, id);
  }

  /** Delete one of the caller's own conversations (8080). */
  @Delete('threads/:id')
  @HttpCode(204)
  async drop(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.ask.drop(auth, id);
  }

  /** Share an answer into a Connect thread the caller is in, with its citations as links (8080). */
  @Post('threads/:id/share')
  @HttpCode(200)
  share(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.ask.share(auth, id, body);
  }
}
