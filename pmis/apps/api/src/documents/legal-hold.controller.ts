import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { LegalHoldService } from './legal-hold.service';

/** Item 19 (migration 1370): legal holds. System Admin or an all-regions delegate of document_types edit; the database decides (403 otherwise). */
@Controller('legal-holds')
export class LegalHoldController {
  constructor(private readonly holds: LegalHoldService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.holds.list(q);
  }

  @Post()
  @HttpCode(201)
  place(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.holds.place(auth, body);
  }

  @Post(':id/release')
  @HttpCode(200)
  release(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.holds.release(auth, id, body);
  }
}
