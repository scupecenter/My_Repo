import { Controller, Get, Param, Query } from '@nestjs/common';
import { HoldersService, Holder } from './holders.service';

/** U-20 (migration 4386): GET /holders/{kind}/{ref}, who holds a task, register record or daily plan now, and who covers for them today. Read only. */
@Controller('holders')
export class HoldersController {
  constructor(private readonly svc: HoldersService) {}

  @Get(':kind')
  many(@Param('kind') kind: string, @Query('refs') refs: string): Promise<{ items: Holder[] }> {
    return this.svc.many(kind, refs ?? '');
  }

  @Get(':kind/:ref')
  one(@Param('kind') kind: string, @Param('ref') ref: string): Promise<Holder> {
    return this.svc.one(kind, ref);
  }
}
