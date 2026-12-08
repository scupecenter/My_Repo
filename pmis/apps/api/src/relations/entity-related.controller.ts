import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { EntityRelatedService } from './entity-related.service';

/** 0.15.904: GET /entities/{kind}/{id}/related, the records linked to a site, company, task, snag, document or warehouse item. */
@Controller('entities')
export class EntityRelatedController {
  constructor(private readonly svc: EntityRelatedService) {}

  @Get(':kind/:id/related')
  related(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string, @Query('group') group?: string, @Query('register_key') registerKey?: string) {
    return this.svc.related(auth, kind, id, { group, register_key: registerKey });
  }
}
