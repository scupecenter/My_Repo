import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { NotificationDeliveriesService } from './notification-deliveries.service';

/** One place to see whether a notification reached the person: in-app, push, mail, webhook (System Admin or a delegate of admin.settings, read only). */
@Controller()
export class NotificationDeliveriesController {
  constructor(private readonly svc: NotificationDeliveriesService) {}

  @Get('admin/notification-deliveries')
  list(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.list(auth, query);
  }
}
