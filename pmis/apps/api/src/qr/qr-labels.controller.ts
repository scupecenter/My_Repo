import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { QrLabelsService } from "./qr-labels.service";

/** ENG-5 (0.15.1449): printable QR labels and scan-to-open. A draft: off by default. */
@Controller()
export class QrLabelsController {
  constructor(private readonly svc: QrLabelsService) {}

  @Get("qr-labels")
  view() {
    return this.svc.publicView();
  }

  @Get("settings/qr-labels")
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/qr-labels")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
