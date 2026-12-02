import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { SnapshotsService } from './snapshots.service';

/** U-10 (migration 3951): the snapshot catalogue (read only) and manual snapshots (append only). System Admin or admin.settings, checked again by each database function. */
@Controller('settings/snapshots')
export class SnapshotsController {
  constructor(private readonly svc: SnapshotsService) {}

  @Get()
  list(@Query() q: unknown) {
    return this.svc.list(q);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @HttpCode(201)
  take(@Body() body: unknown) {
    return this.svc.take(body);
  }
}
