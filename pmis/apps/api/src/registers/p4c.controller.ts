import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { P4cService } from './p4c.service';

/** P4c (contract 0.12.11, migration 0063): HLC purchase requests of an HLC record (Q150), the Dismantle order picker (Q114), the legacy HLC migration (Q139). */
@Controller('registers')
export class P4cController {
  constructor(private readonly p4c: P4cService) {}

  @Put('hlc/records/:id/purchase-requests')
  async setLinks(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.p4c.setHlcPurchaseRequests(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('dismantle/order-options')
  orderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.dismantleOrderOptions(auth, q);
  }

  @Get('dismantle/rn-options')
  rnOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.dismantleRnOptions(auth, q);
  }

  @Get('warehouse/order-options')
  warehouseOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q);
  }

  /** 0.15.92: the same picker for the Car dispatcher and Financial advances (`procurement_record_id`); each needs its own module view, the SQL adds the Procurement view. */
  @Get('car_dispatcher/order-options')
  carOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'car_dispatcher');
  }

  @Get('financial_advances/order-options')
  advanceOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'financial_advances');
  }

  /** The same picker for the Issue log and Quality (`procurement_order_id`; the contractor comes from the order). */
  @Get('issues/order-options')
  issueOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'issues');
  }

  /** F2: the same picker for Change Control (`procurement_order_id`). */
  @Get('change_control/order-options')
  changeControlOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'change_control');
  }

  @Get('quality/order-options')
  qualityOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'quality');
  }

  /** D58: the advances an expense or settlement may name (`advance_id`): approved, disbursed or in settlement, of the site when it is given. */
  @Get('financial_advances/advance-options')
  advanceIdOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.advanceOptions(auth, q);
  }

  /** D58: the same order picker for the Invoices register (`procurement_record_id`). */
  @Get('invoices/order-options')
  invoiceOrderOptions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.p4c.warehouseOrderOptions(auth, q, 'invoices');
  }

  /** D58: the companies of the Contractors list an invoice may name as its supplier (`supplier_party_id`); needs the Invoices view. */
  @Get('invoices/supplier-options')
  invoiceSupplierOptions(@Auth() auth: AuthContext) {
    return this.p4c.invoiceSupplierOptions(auth);
  }

  /** L8: the relations map of a site (read only). */
  @Get('site-relations/:site_id')
  siteRelations(@Auth() auth: AuthContext, @Param('site_id') siteId: string) {
    return this.p4c.siteRelations(auth, siteId);
  }

  /** D60 phase 3: the Linked records view of a site. */
  @Get('site-linked/:site_id')
  siteLinked(@Auth() auth: AuthContext, @Param('site_id') siteId: string) {
    return this.p4c.siteLinked(auth, siteId);
  }

  /** D60 follow-up: the orphan counts of every declared link, for the Settings links editor (System Admin). */
  /** L3: the link health of every declared link, with example records to fix (System Admin). */
  @Get('links/health')
  registerLinkHealth(@Auth() auth: AuthContext) {
    return this.p4c.registerLinkHealth(auth);
  }

  @Get('links/orphans')
  registerLinkOrphans(@Auth() auth: AuthContext) {
    return this.p4c.registerLinkOrphans(auth);
  }

  /** D60: the declared links of a register (the generic link declaration, table register_links). */
  @Get(':key/links')
  registerLinks(@Auth() auth: AuthContext, @Param('key') key: string) {
    return this.p4c.registerLinks(auth, key);
  }

  /** D60: the generic picker of a declared link field. */
  /** L1: the values to copy from the picked record into empty fields of the record (rules of Settings, same rights as the picker). */
  @Get(':key/link-derive/:field')
  registerLinkDerive(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Query() q: Record<string, unknown>) {
    return this.p4c.registerLinkDerive(auth, key, field, q);
  }

  @Get(':key/link-options/:field')
  registerLinkOptions(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Query() q: Record<string, unknown>) {
    return this.p4c.registerLinkOptions(auth, key, field, q);
  }

  /** L2: the closest records to propose for an empty link field (same rights as the picker). */
  @Get(':key/link-suggest/:field')
  registerLinkSuggest(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Query() q: Record<string, unknown>) {
    return this.p4c.registerLinkSuggest(auth, key, field, q);
  }

  /** L7: the conflicts a draft record would meet later (team and scope, contract, expired permit); a warning, never a block. */
  @Get(':key/save-warnings')
  registerSaveWarnings(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.p4c.registerSaveWarnings(auth, key, q);
  }

  @Get('issues/risk-options')
  issueRiskOptions(@Auth() auth: AuthContext) {
    return this.p4c.issueRiskOptions(auth);
  }

  @Get('risks/:entity_id/issues')
  riskIssues(@Auth() auth: AuthContext, @Param('entity_id') entityId: string) {
    return this.p4c.riskIssues(auth, entityId);
  }

  /** AUD-RG-RSK-CREATE-ISSUE (5139): one Issue draft per affected site of a Materialized risk. */
  @Post('risks/:entity_id/create-issues')
  @HttpCode(201)
  riskCreateIssues(@Auth() auth: AuthContext, @Param('entity_id') entityId: string) {
    return this.p4c.riskCreateIssues(auth, entityId);
  }

  @Get('procurement/:entity_id/receipts')
  orderReceipts(@Auth() auth: AuthContext, @Param('entity_id') entityId: string) {
    return this.p4c.orderReceipts(auth, entityId);
  }

  /** 0324: the records linked to this record, in both directions. */
  @Get(':register_key/:entity_id/related')
  related(@Auth() auth: AuthContext, @Param('register_key') key: string, @Param('entity_id') entityId: string, @Query() q: Record<string, unknown>) {
    return this.p4c.relatedRecords(auth, key, entityId, q);
  }

  /** I-3 stage 1 (4207): typed relations between register records (blocks, duplicates, relates). */
  @Get(':register_key/records/:entity_id/relations')
  relations(@Auth() auth: AuthContext, @Param('register_key') key: string, @Param('entity_id') entityId: string) {
    return this.p4c.recordRelations(auth, key, entityId);
  }

  @Post(':register_key/records/:entity_id/relations')
  @HttpCode(201)
  addRelation(@Auth() auth: AuthContext, @Param('register_key') key: string, @Param('entity_id') entityId: string, @Body() body: unknown) {
    return this.p4c.addRecordRelation(auth, key, entityId, body);
  }

  @Delete(':register_key/records/:entity_id/relations/:relation_id')
  removeRelation(@Auth() auth: AuthContext, @Param('register_key') key: string, @Param('entity_id') entityId: string, @Param('relation_id') relationId: string) {
    return this.p4c.removeRecordRelation(auth, key, entityId, relationId);
  }

  @Post('hlc/legacy-migration')
  @HttpCode(200)
  legacy(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.p4c.legacyMigration(auth, body);
  }
}
