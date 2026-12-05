import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { BaselineService } from './baseline.service';

type Json = Record<string, unknown>;

/** F-3 (migration 4126): the writer of the baseline versions, behind the `baseline` module (Settings > Workflow > Baseline). */
@Controller('settings/baseline/versions')
export class BaselineController {
  constructor(private readonly svc: BaselineService) {}

  @Get()
  async list(): Promise<Json> {
    return this.svc.list();
  }

  @Post()
  async create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Json> {
    return this.svc.create(auth, body);
  }

  @Get(':id')
  async one(@Param('id') id: string): Promise<Json> {
    return this.svc.one(id);
  }

  @Put(':id/entries')
  async saveEntry(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Json> {
    return this.svc.saveEntry(auth, id, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Json> {
    return this.svc.approve(auth, id, body);
  }
}
