import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { RelationshipsService } from './relationships.service';

/** Report2 relationships settings/lifecycle (tag `settings`, migration 9111). The session guard is global; the database checks the rights. */
@Controller('settings/relationships')
export class RelationshipsController {
  constructor(private readonly svc: RelationshipsService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Put()
  put(@Body() body: unknown) {
    return this.svc.put(body);
  }

  @Post('validate-fks')
  @HttpCode(200)
  validateFks(@Body() body: unknown) {
    return this.svc.validateFks(body);
  }

  @Post('contractors/:id/active')
  @HttpCode(200)
  setContractorActive(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.setContractorActive(id, body);
  }

  @Post('users/:id/reassign')
  @HttpCode(200)
  reassignUser(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.reassignUser(id, body);
  }
}
