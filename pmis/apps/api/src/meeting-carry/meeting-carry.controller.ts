import { Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MeetingCarryService } from './meeting-carry.service';

/** Item 29 (contract tag `registers` and `settings`, 0.15.6021): carry the open actions of the previous meeting to this one. */
@Controller()
export class MeetingCarryController {
  constructor(private readonly svc: MeetingCarryService) {}

  @Get('registers/meetings/records/:id/carry-state')
  state(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.state(auth, id);
  }

  @Post('registers/meetings/records/:id/carry-actions')
  carry(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.carry(auth, id);
  }
}
