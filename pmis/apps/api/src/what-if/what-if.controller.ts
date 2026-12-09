import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { WhatIfService } from './what-if.service';

/** N-134: What-if schedule simulation. Off until Settings > Screens > Interface switches it on; the database answers 404 while it is off. */
@Controller('what-if')
export class WhatIfController {
  constructor(private readonly svc: WhatIfService) {}

  @Post('run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.run(auth, body);
  }

  @Get('scenarios')
  list() {
    return this.svc.list();
  }

  @Post('scenarios')
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, null, body);
  }

  @Get('scenarios/:id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Put('scenarios/:id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(auth, id, body);
  }

  @Delete('scenarios/:id')
  @HttpCode(204)
  async hide(@Param('id') id: string): Promise<void> {
    await this.svc.hide(id);
  }
}
