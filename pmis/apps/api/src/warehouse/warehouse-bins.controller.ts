import { Body, Controller, Get, Headers, Param, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { oneParam, type Query as Q } from "../common/query";
import { WarehouseBinsService } from "./warehouse-bins.service";

/** Contract tag `warehouse`, 0.15.1491 (migration 1491): bin or shelf per item per store, its setting (off by default) and the top level of an item. */
@Controller()
export class WarehouseBinsController {
  constructor(private readonly svc: WarehouseBinsService) {}

  @Get("warehouse/bins")
  list(@Query() q: Q) {
    return this.svc.list(oneParam(q, "item_id"), oneParam(q, "site_id"));
  }

  @Put("warehouse/bins/:itemId/:siteId")
  save(@Param("itemId") itemId: string, @Param("siteId") siteId: string, @Body() body: unknown) {
    return this.svc.save(itemId, siteId, body);
  }

  @Put("warehouse/store-bins/:itemId/:storeId")
  saveStoreBin(@Param("itemId") itemId: string, @Param("storeId") storeId: string, @Body() body: unknown) {
    return this.svc.saveStoreBin(itemId, storeId, body);
  }

  @Put("warehouse/reorder-max/:itemId")
  saveMax(@Param("itemId") itemId: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveMax(itemId, ifMatch, body);
  }

  @Get("settings/warehouse-bins")
  setting() {
    return this.svc.setting();
  }

  @Put("settings/warehouse-bins")
  async saveSetting(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSetting(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
