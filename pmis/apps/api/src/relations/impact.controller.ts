import { Controller, Get, Param } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ImpactService } from './impact.service';

/** 0.15.1100: what depends on a record, before it is voided, cancelled or merged. Read only. */
@Controller()
export class ImpactController {
  constructor(private readonly svc: ImpactService) {}

  @Get('entities/:kind/:id/impact')
  entity(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.entity(auth, kind, id);
  }

  @Get('registers/:register_key/records/:entity_id/impact')
  record(@Auth() auth: AuthContext, @Param('register_key') key: string, @Param('entity_id') entityId: string) {
    return this.svc.record(auth, key, entityId);
  }
}
