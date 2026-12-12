import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MyDayBulkService } from './my-day-bulk.service';

/** C5-14 (migration 10561, contract 0.15.10561): bulk actions from inside the My Day page. Approve and start stay in their full screens. */
@Controller()
export class MyDayBulkController {
  constructor(private readonly svc: MyDayBulkService) {}

  @Post('me/day/bulk')
  @HttpCode(200)
  bulk(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.bulk(auth, body);
  }
}
