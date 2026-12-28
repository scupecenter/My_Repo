import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { EntityRelatedService } from './entity-related.service';

/** 0.15.904: GET /entities/{kind}/{id}/related, the records linked to a site, company, task, snag, document or warehouse item. */
@Controller('entities')
export class EntityRelatedController {
  constructor(private readonly svc: EntityRelatedService) {}

  /** REL-25 (12900): family-vs-union parity proof for the five record engines. */
  @Get('engine/parity')
  engineParity() {
    return this.svc.engineParity();
  }

  @Get(':kind/:id/related')
  related(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.related(auth, kind, id);
  }

  /** REL-17: GET /entities/{kind}/{id}/graph, the typed link graph of any catalogue kind (asset, ticket, contract, ...). */
  @Get(':kind/:id/graph')
  graph(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.graph(auth, kind, id);
  }

  /** Relationship & Trigger Impact View: multi-level paths, affected link_triggers/automation_flows and an optional value trace, before editing. Read only. */
  @Get(':kind/:id/impact')
  impact(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.svc.impact(auth, kind, id, q);
  }
}
