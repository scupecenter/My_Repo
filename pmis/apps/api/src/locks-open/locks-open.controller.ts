import { Controller, Get, Query } from '@nestjs/common';
import { oneParam, type Query as Q } from '../common/query';
import { LocksOpenService } from './locks-open.service';

/** Contract tag `locks`: the one list of every open lock (U-09 step 5). Read only. */
@Controller('locks')
export class LocksOpenController {
  constructor(private readonly svc: LocksOpenService) {}

  @Get('open')
  list(@Query() q: Q) {
    return this.svc.list(oneParam(q, 'kind'));
  }
}
