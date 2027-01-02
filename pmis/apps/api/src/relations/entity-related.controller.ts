import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { EntityRelatedService } from './entity-related.service';

/** 0.15.904: GET /entities/{kind}/{id}/related, the records linked to a site, company, task, snag, document or warehouse item. */
@Controller('entities')
export class EntityRelatedController {
  constructor(private readonly svc: EntityRelatedService) {}

  /** REL-25 (999629): family-vs-union parity proof for the five record engines. */
  @Get('engine/parity')
  engineParity() {
    return this.svc.engineParity();
  }

  /** REL-17 (999630): asset detail read (O&M asset table when landed). */
  @Get('asset/:id/detail')
  assetDetail(@Param('id') id: string) {
    return this.svc.assetDetail(id);
  }

  /** REL-20 (999630): delete-impact preview counts. */
  @Get('delete-impact')
  deleteImpact(@Query('table') table: string, @Query('id') id: string) {
    return this.svc.deleteImpact(table ?? '', id ?? '');
  }

  /** REL-25 (999630): one-family physical merge step, admin + reason. */
  @Post('engine/merge-step')
  @HttpCode(200)
  engineMergeStep(@Body() body: unknown) {
    return this.svc.engineMergeStep(body);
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
