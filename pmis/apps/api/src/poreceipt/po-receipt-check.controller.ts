import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PoReceiptCheckService } from "./po-receipt-check.service";

/** WH-2 (0.15.1484): goods receipt checked against the Procurement order. A draft: off by default. */
@Controller()
export class PoReceiptCheckController {
  constructor(private readonly svc: PoReceiptCheckService) {}

  @Get("warehouse/po-receipt-check-settings")
  view(@Auth() auth: AuthContext) {
    return this.svc.publicView(auth);
  }

  @Get("settings/warehouse-po-receipt-check")
  async getSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/warehouse-po-receipt-check")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
