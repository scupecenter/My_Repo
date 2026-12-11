import { Controller, Get } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MyDayMeetingsService } from './my-day-meetings.service';

/** C5-13 (migration 10560, contract 0.15.10560): today's meetings for the seventh My Day box. */
@Controller()
export class MyDayMeetingsController {
  constructor(private readonly svc: MyDayMeetingsService) {}

  @Get('me/day/meetings')
  meetings(@Auth() auth: AuthContext) {
    return this.svc.meetings(auth);
  }
}
