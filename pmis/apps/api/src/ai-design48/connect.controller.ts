import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Design48ConnectService } from './connect.service';

/** ai-design48 connect surface: settings/permissions descriptor plus the operation dispatch. */
@Controller()
export class Design48ConnectController {
  constructor(private readonly svc: Design48ConnectService) {}

  @Get('ai/design48/connect/surface')
  async surface(@Auth() auth: AuthContext) {
    return this.svc.surface(auth);
  }

  @Post('ai/design48/connect/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.run(auth, body);
  }
}
