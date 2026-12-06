import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { RecordChecklistService } from './record-checklist.service';

/** UX-6 step 1: the checklist of a task, a snag or a register record, with its roll-up % (contract tag `tasks`, 0.15.1066). */
@Controller('checklists/:kind/:entity_id')
export class RecordChecklistController {
  constructor(private readonly svc: RecordChecklistService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('entity_id') id: string) {
    return this.svc.list(auth, kind, id);
  }

  @Post()
  @HttpCode(201)
  add(@Param('kind') kind: string, @Param('entity_id') id: string, @Body() body: unknown) {
    return this.svc.add(kind, id, body);
  }

  @Patch(':item_id')
  set(@Param('kind') kind: string, @Param('entity_id') id: string, @Param('item_id') item: string, @Body() body: unknown) {
    return this.svc.set(kind, id, item, body);
  }

  @Delete(':item_id')
  @HttpCode(204)
  async remove(@Param('kind') kind: string, @Param('entity_id') id: string, @Param('item_id') item: string): Promise<void> {
    await this.svc.remove(kind, id, item);
  }
}
