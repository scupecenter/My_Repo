import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { StockCountService } from "./stock-count.service";

/** WH-1 (0.15.1459): warehouse stock count; the variance posts as an ordinary adjustment. A draft: off by default. */
@Controller()
export class StockCountController {
  constructor(private readonly svc: StockCountService) {}

  @Get("warehouse/stock-count-settings")
  view() {
    return this.svc.publicView();
  }

  @Get("settings/warehouse-stock-count")
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/warehouse-stock-count")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
