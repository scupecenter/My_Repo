import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { oneParam, type Query as Q } from "../common/query";
import { WarehouseLocationsService } from "./warehouse-locations.service";

/** Contract tag `warehouse`, 0.15.3490 (migration 3490): locations below a store, item placement, picking order and the setting (off by default). */
@Controller()
export class WarehouseLocationsController {
  constructor(private readonly svc: WarehouseLocationsService) {}

  @Get("warehouse/locations")
  list(@Query() q: Q) {
    return this.svc.list(oneParam(q, "site_id"));
  }

  @Post("warehouse/locations")
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Patch("warehouse/locations/:id")
  patch(@Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.patch(id, ifMatch, body);
  }

  @Delete("warehouse/locations/:id")
  remove(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.remove(id, body);
  }

  @Put("warehouse/bins/:itemId/:siteId/location")
  place(@Param("itemId") itemId: string, @Param("siteId") siteId: string, @Body() body: unknown) {
    return this.svc.place(itemId, siteId, body);
  }

  @Post("warehouse/pick-order")
  @HttpCode(200)
  pickOrder(@Body() body: unknown) {
    return this.svc.pickOrder(body);
  }

  @Get("settings/warehouse-locations")
  setting() {
    return this.svc.setting();
  }

  @Put("settings/warehouse-locations")
  async saveSetting(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSetting(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
