import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Design48ReportQalService } from './report-qal.service';

/** ai-design48 report-qal surface: settings/permissions descriptor plus the operation dispatch. */
@Controller()
export class Design48ReportQalController {
  constructor(private readonly svc: Design48ReportQalService) {}

  @Get('ai/design48/report-qal/surface')
  async surface(@Auth() auth: AuthContext) {
    return this.svc.surface(auth);
  }

  @Post('ai/design48/report-qal/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.run(auth, body);
  }
}
