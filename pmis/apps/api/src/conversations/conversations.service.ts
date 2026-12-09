import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { AnnouncementsService } from '../announcements/announcements.service';
import { MessagesService } from '../messages/messages.service';
import { NotificationsService } from '../notifications/notifications.service';

/** U-16: one unread answer over the conversation parts that stay separate stores (messages, announcements, mentions). */
export interface ConversationsUnreadDto { messages: number; announcements: number; mentions: number; total: number }

/**
 * Conversations: the three things people write to each other are different tables with different rules (chat between two people,
 * a broadcast that needs an answer, a note on a record that names someone). They are not merged. This reads the one thing they share,
 * what the caller has not read yet, from each store's own rule, so the Inbox and the Messages page show one count.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly messages: MessagesService,
    private readonly announcements: AnnouncementsService,
    private readonly notifications: NotificationsService,
  ) {}

  async unread(auth: AuthContext): Promise<ConversationsUnreadDto> {
    const [messages, announcements, mentions] = await Promise.all([
      this.messages.unreadThreads(auth),
      this.announcements.pendingCount(auth),
      this.notifications.unreadOfKind(auth, 'mention'),
    ]);
    return { messages, announcements, mentions, total: messages + announcements + mentions };
  }
}
