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
import { IdempotencyService } from "../common/idempotency.service";
import { AsBuiltItemsService } from "./as-built-items.service";
import { MaterialsFlowService } from "./materials-flow.service";
import { WarehouseConfigService } from "./warehouse-config.service";
import { WarehouseService } from "./warehouse.service";

/** Warehouse (contract tag `warehouse`): item master, stock, movements. */
@Controller("warehouse")
export class WarehouseController {
  constructor(
    private readonly wh: WarehouseService,
    private readonly cfg: WarehouseConfigService,
    private readonly flow: MaterialsFlowService,
    private readonly idem: IdempotencyService,
  ) {}

  /** FINAL-H4: BOQ, received, issued, returned and installed per item with the differences, derived and read only. */
  @Get("materials-flow")
  materialsFlow() {
    return this.flow.flow();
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

  // Contract 0.15.1540: stores of a region (configuration).
  @Get("stores")
  stores(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.cfg.listStores(auth, q);
  }

  @Post("stores")
  async createStore(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.cfg.saveStore(null, undefined, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("stores/:storeId")
  async putStore(
    @Param("storeId") storeId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.saveStore(storeId, ifMatch, body);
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
  // Contract 0.15.1540: stores of a region (configuration).
  @Get("stores")
  stores(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.cfg.listStores(auth, q);
  }

  @Post("stores")
  async createStore(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.cfg.saveStore(null, undefined, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("stores/:storeId")
  async putStore(
    @Param("storeId") storeId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.cfg.saveStore(storeId, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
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

  @Get("items/:id/serials")
  itemSerials(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.wh.listSerials(auth, id);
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

  // 1497: the valuation switch and the serial lookup.
  @Get("valuation")
  async valuation(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.wh.getValuation(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("valuation")
  async putValuation(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.setValuation(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("serials/:serial")
  serial(@Auth() auth: AuthContext, @Param("serial") serial: string) {
    return this.wh.serialLookup(auth, serial);
  }

  @Get("stock")
  stock(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.stock(auth, q);
  }

  // Contract 0.15.1594: stock per item and store.
  @Get("stock/stores")
  storeStock(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.wh.storeStock(auth, q);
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
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.wh.getMovement(auth, id);
    res.setHeader("ETag", etagHeader(r.version as number));
    return r;
  }

  // Contract 0.15.1595: read-only pick list of a movement.
  @Get("movements/:id/pick-list")
  pickList(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.wh.pickList(auth, id);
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
