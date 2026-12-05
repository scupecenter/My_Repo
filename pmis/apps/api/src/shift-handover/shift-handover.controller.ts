import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IdempotencyService } from '../common/idempotency.service';
import { ShiftHandoverService } from './shift-handover.service';

/** The shift handover log of a site (N-138, contract tag `sites`): end-of-shift notes the next shift reads and confirms. */
@Controller('sites/:site_id/shift-handovers')
export class ShiftHandoverController {
  constructor(private readonly svc: ShiftHandoverService, private readonly idem: IdempotencyService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Param('site_id') siteId: string) {
    return this.svc.list(auth, siteId);
  }

  @Post()
  @HttpCode(201)
  add(@Auth() auth: AuthContext, @Param('site_id') siteId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined) {
    return this.idem.run(auth.user.id, `addShiftHandover:${siteId}`, key, body ?? null, () => this.svc.add(auth, siteId, body));
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('site_id') siteId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.update(auth, siteId, id, body);
  }

  @Post(':id/submit')
  submit(@Auth() auth: AuthContext, @Param('site_id') siteId: string, @Param('id') id: string) {
    return this.svc.submit(auth, siteId, id);
  }

  @Post(':id/confirm')
  confirm(@Auth() auth: AuthContext, @Param('site_id') siteId: string, @Param('id') id: string) {
    return this.svc.confirm(auth, siteId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async void(@Param('site_id') siteId: string, @Param('id') id: string): Promise<void> {
    await this.svc.void(siteId, id);
  }
}
