import { Controller, Get } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ConversationsService, type ConversationsUnreadDto } from './conversations.service';

@Controller('me/conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get('unread')
  unread(@Auth() auth: AuthContext): Promise<ConversationsUnreadDto> {
    return this.conversations.unread(auth);
  }
}
