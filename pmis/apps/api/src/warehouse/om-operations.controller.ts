import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { OmOperationsService } from './om-operations.service';

/** O&M operations (999729): PM/CM/EM dispatch + SLA, spare parts in Warehouse, work-order materials, reconciliation, BOM, reorder. */
@Controller('warehouse/om')
export class OmOperationsController {
  constructor(private readonly om: OmOperationsService) {}

  @Get('dispatch-board')
  dispatchBoard(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.om.dispatchBoard(auth, q);
  }

  @Post('work-orders/:id/dispatch')
  @HttpCode(200)
  dispatch(@Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.om.dispatch(auth, id, ifMatch, body);
  }

  @Get('spare-parts')
  spareParts(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.om.spareParts(auth, q);
  }

  @Put('spare-parts/:itemId')
  setSparePart(@Auth() auth: AuthContext, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.om.setSparePart(auth, itemId, body);
  }

  @Post('work-orders/:entityId/materials/issue')
  @HttpCode(201)
  issue(@Auth() auth: AuthContext, @Param('entityId') entityId: string, @Body() body: unknown) {
    return this.om.workOrderMaterials(auth, entityId, 'issue', body);
  }

  @Post('work-orders/:entityId/materials/return')
  @HttpCode(201)
  returnMaterials(@Auth() auth: AuthContext, @Param('entityId') entityId: string, @Body() body: unknown) {
    return this.om.workOrderMaterials(auth, entityId, 'return', body);
  }

  @Get('material-reconciliation')
  reconciliation(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.om.materialReconciliation(auth, q);
  }

  @Get('boms')
  boms(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.om.listBoms(auth, q);
  }

  @Post('boms')
  @HttpCode(201)
  saveBom(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.om.saveBom(auth, body);
  }

  @Get('reorder-candidates')
  reorder(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.om.reorderCandidates(auth, q);
  }
  @Delete('boms/:id')
  deleteBom(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.om.deleteBom(auth, id, body);
  }

  @Delete('spare-parts/:itemId')
  deleteSparePart(@Auth() auth: AuthContext, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.om.deleteSparePart(auth, itemId, body);
  }
}
