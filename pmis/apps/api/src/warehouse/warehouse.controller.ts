import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { IdempotencyService } from "../db/idempotency.service";
import { AsBuiltItemsService } from "./as-built-items.service";
import { MaterialsFlowService } from "./materials-flow.service";
import { SparePartsService } from "./spare-parts.service";
import { WarehouseConfigService } from "./warehouse-config.service";
import { WarehouseService } from "./warehouse.service";

/** Warehouse (contract tag `warehouse`): item master, stock, movements. */
@Controller("warehouse")
export class WarehouseController {
  constructor(
    private readonly wh: WarehouseService,
    private readonly cfg: WarehouseConfigService,
    private readonly flow: MaterialsFlowService,
    private readonly spare: SparePartsService,
    private readonly idem: IdempotencyService,
  ) {}

  /** FINAL-H4: BOQ, received, issued, returned and installed per item with the differences, derived and read only. */
  @Get("materials-flow")
  materialsFlow() {
    return this.flow.flow();
  }

  /** 999812: spare parts only: contract allocation, reorder state and issued - installed - returned = remaining, derived and read only. */
  @Get("spare-parts/reconciliation")
  sparePartsReconciliation() {
    return this.flow.spareParts();
  }

  /** 999726: contractual spare parts inside the one Warehouse (off by default). */
  @Get("spare-parts/settings")
  spareSettings() {
    return this.spare.settings();
  }

  @Put("spare-parts/settings")
  async saveSpareSettings(
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.spare.saveSettings(ifMatch, body);
    res.setHeader("ETag", etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get("spare-parts/allocations")
  spareAllocations(@Query() q: Record<string, unknown>) {
    return this.spare.allocations(q);
  }

  @Post("spare-parts/allocations")
  @HttpCode(201)
  async createSpareAllocation(
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.spare.saveAllocation(ifMatch, body);
    res.setHeader("ETag", etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Patch("spare-parts/allocations/:id")
  async updateSpareAllocation(
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.spare.saveAllocation(ifMatch, {
      ...(body as Record<string, unknown>),
      id,
    });
    res.setHeader("ETag", etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Post("spare-parts/allocations/:id/consume")
  @HttpCode(200)
  consumeSpareAllocation(
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    return this.spare.consume(id, ifMatch, body);
  }

  @Post("spare-parts/allocations/:id/transfer-custody")
  @HttpCode(200)
  transferSpareCustody(
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    return this.spare.transferCustody(id, ifMatch, body);
  }

  @Get("material-reconciliation")
  materialReconciliation(@Query() q: Record<string, unknown>) {
    return this.spare.reconciliation(q);
  }

  @Post("material-reconciliation/finalize")
  @HttpCode(201)
  finalizeMaterialReconciliation(@Body() body: unknown) {
    return this.spare.finalizeReconciliation(body);
  }

  // Migration 0053 (P7): the TE dispatch of each site (D6), the region WL vendors (D58) and the owner data still missing (Q107).
  @Get("dispatch-status")
  dispatch(@Query() q: Record<string, unknown>) {
    return this.cfg.dispatchList(q);
  }

  // Migration 2912 (RG-ASB): where the CW PAC form takes its quantities.
  @Get("pac-settings")
  pacSettings(@Auth() auth: AuthContext) {
    return this.cfg.getPacSettings(auth);
  }

  @Put("pac-settings")
  async putPacSettings(
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.putPacSettings(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dispatch-status/:siteId")
  dispatchSite(@Param("siteId") siteId: string) {
    return this.cfg.dispatchSite(siteId);
  }

  @Get("region-vendors")
  regionVendors(@Auth() auth: AuthContext) {
    return this.cfg.listRegionVendors(auth);
  }

  @Put("region-vendors/:regionId")
  async putRegionVendor(
    @Param("regionId") regionId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.putRegionVendor(regionId, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  // Contract 0.15.1541: suppliers of an item (a preferred one and a list).
  @Get("items/:itemId/suppliers")
  itemSuppliers(@Param("itemId") itemId: string) {
    return this.cfg.listItemSuppliers(itemId);
  }

  @Put("items/:itemId/suppliers/:partyId")
  putItemSupplier(@Param("itemId") itemId: string, @Param("partyId") partyId: string, @Body() body: unknown) {
    return this.cfg.putItemSupplier(itemId, partyId, body);
  }

  // Contract 0.15.342: reorder limits and supplier returns (RMA).
  @Get("reorder-limits")
  reorderLimits(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.cfg.listReorderLimits(auth, q);
  }

  @Put("reorder-limits/:itemId")
  async putReorderLimit(
    @Param("itemId") itemId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    return this.cfg.putReorderLimit(itemId, ifMatch, body);
  }

  @Get("rma")
  rmaList(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.cfg.listRma(auth, q);
  }

  @Get("rma/suppliers")
  rmaSuppliers(@Auth() auth: AuthContext) {
    return this.cfg.rmaSuppliers(auth);
  }

  @Get("rma/prefill")
  rmaPrefill(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.cfg.rmaPrefill(auth, q);
  }

  @Post("rma")
  rmaCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.cfg.createRma(auth, body);
  }

  @Post("rma/:id/status")
  @HttpCode(200)
  rmaStatus(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    return this.cfg.setRmaStatus(auth, id, ifMatch, body);
  }

  @Get("config-gaps")
  configGaps(@Auth() auth: AuthContext) {
    return this.cfg.configGaps(auth);
  }

  @Get("items")
  items(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.listItems(auth, q);
  }

  @Post("items")
  @HttpCode(201)
  async createItem(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.createItem(auth, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("items/:id")
  async item(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.getItem(auth, id);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("item-columns")
  itemColumns(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.itemColumns(auth, q);
  }

  @Post("item-columns")
  async createItemColumn(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.wh.createItemColumn(auth, body)) as { version?: number };
    res.status(201);
    if (r.version) res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Patch("item-columns/:code")
  async updateItemColumn(
    @Auth() auth: AuthContext,
    @Param("code") code: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = (await this.wh.updateItemColumn(auth, code, ifMatch, body)) as { version?: number };
    if (r.version) res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Patch("items/:id")
  async updateItem(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.updateItem(auth, id, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  /** Migration 0567: the audit trail of one item with the field changes (System Admin or a warehouse_items delegate). Restore uses PATCH items/:id. */
  @Get("items/:id/history")
  itemHistory(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.wh.itemHistory(auth, id);
  }

  @Delete("items/:id")
  @HttpCode(200)
  deleteItem(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Query("reason") reason: unknown,
  ) {
    return this.wh.deleteItem(auth, id, ifMatch, reason);
  }

  @Get("stock")
  stock(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.stock(auth, q);
  }

  // N-101 (migration 0851): the gate log and the demand forecast of the plan.
  @Get("gate-log")
  gateLog(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.listGateLog(auth, q);
  }

  @Post("gate-log")
  @HttpCode(201)
  addGateLog(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.wh.addGateLog(auth, body);
  }

  @Get("demand")
  demand(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.demand(auth, q);
  }

  @Get("movements")
  movements(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.listMovements(auth, q);
  }

  @Post("movements")
  @HttpCode(201)
  async createMovement(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.createMovement(auth, body);
    res.setHeader("ETag", etagHeader(r.version as number));
    return r;
  }

  // Q270 (migration 0067): the three movements that take quarantined stock out again.
  @Post("quarantine-exits")
  @HttpCode(201)
  async createQuarantineExit(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    // 1406 (idempotency audit): a replay after a lost answer returns the first answer and does not take the stock out twice.
    const r = await this.idem.run(auth.user.id, "createQuarantineExit", key, body ?? null, () => this.wh.createQuarantineExit(auth, body));
    res.setHeader("ETag", etagHeader(r.version as number));
    return r;
  }

  @Get("movements/:id")
  async movement(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Query("perspective") perspective: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.getMovement(auth, id, perspective);
    res.setHeader("ETag", etagHeader(r.version as number));
    return r;
  }

  @Post("movements/:id/cancel")
  @HttpCode(200)
  async cancel(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.cancelMovement(auth, id, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version as number));
    return r;
  }
}

/** The As-Built item list (contract tag `as-built`): editable items linked to Warehouse codes (Q74). */
@Controller("as-built")
export class AsBuiltItemsController {
  constructor(private readonly items: AsBuiltItemsService) {}

  @Get("items")
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.items.list(auth, q);
  }

  @Post("items")
  @HttpCode(201)
  async create(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.items.createItem(auth, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("items/:id")
  async get(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.items.get(auth, id);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Patch("items/:id")
  async update(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.items.updateItem(auth, id, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}

/** Numbering sequences (contract tag `forms`, Q106): the numbering service, separate from the PDF; the warehouse documents use it today. */
@Controller("number-sequences")
export class NumberSequencesController {
  constructor(private readonly cfg: WarehouseConfigService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.cfg.listSequences(auth);
  }

  @Post()
  @HttpCode(201)
  async create(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.createSequence(body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Patch(":key")
  async update(
    @Param("key") key: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.updateSequence(key, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
