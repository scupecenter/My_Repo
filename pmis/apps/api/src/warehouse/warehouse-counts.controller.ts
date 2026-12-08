import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { oneParam, type Query as Q } from "../common/query";
import { WarehouseCountsService } from "./warehouse-counts.service";

/** Contract tag `warehouse`, 0.15.3520 (migration 3520): cycle count sheets, the variance adjustment and the setting (off by default). */
@Controller()
export class WarehouseCountsController {
  constructor(private readonly svc: WarehouseCountsService) {}

  @Get("warehouse/counts")
  list(@Query() q: Q) {
    return this.svc.list(oneParam(q, "status"));
  }

  @Post("warehouse/counts")
  open(@Body() body: unknown) {
    return this.svc.open(body);
  }

  @Get("warehouse/counts/:id")
  get(@Param("id") id: string) {
    return this.svc.get(id);
  }

  @Post("warehouse/counts/:id/items")
  addItem(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.addItem(id, body);
  }

  @Put("warehouse/counts/:id/lines")
  enter(@Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.enter(id, ifMatch, body);
  }

  @Post("warehouse/counts/:id/close")
  @HttpCode(200)
  close(@Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.close(id, ifMatch, body);
  }

  @Post("warehouse/counts/:id/cancel")
  @HttpCode(200)
  cancel(@Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.cancel(id, ifMatch, body);
  }

  @Get("settings/warehouse-counts")
  setting() {
    return this.svc.setting();
  }

  @Put("settings/warehouse-counts")
  async saveSetting(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSetting(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
