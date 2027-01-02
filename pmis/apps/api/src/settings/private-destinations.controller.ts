import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PrivateDestinationsService } from './private-destinations.service';

/** INT-04 Settings > Security private destinations (9999995). */
@Controller('settings/security/private-destinations')
export class PrivateDestinationsController {
  constructor(private readonly svc: PrivateDestinationsService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Put()
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, body);
  }

  @Post('test')
  @HttpCode(200)
  test(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.test(auth, body);
  }
}
