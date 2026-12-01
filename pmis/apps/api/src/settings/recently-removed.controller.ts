import { Controller, Get } from '@nestjs/common';
import { Auth } from '../auth/auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { RecentlyRemovedService } from './recently-removed.service';

/** WH-29 (0.15.1515): the read-only "Recently removed" index of retired/inactive admin objects. */
@Controller('settings/recently-removed')
export class RecentlyRemovedController {
  constructor(private readonly removed: RecentlyRemovedService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.removed.list(auth);
  }
}
