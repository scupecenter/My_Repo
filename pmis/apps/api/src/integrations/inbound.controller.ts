import { Controller, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { Public } from "../auth/decorators";
import { InboundService } from "./inbound.service";

/**
 * The receiver. Public on purpose: a machine has no session. Authentication is the per-key HMAC signature checked in the service; the route changes nothing
 * for a caller that is not signed correctly.
 */
@Controller("inbound")
export class InboundReceiveController {
  constructor(private readonly svc: InboundService) {}

  @Public()
  @Post(":code")
  async receive(@Param("code") code: string, @Req() req: Request & { rawBody?: Buffer }, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.receive(code, req.ip ?? null, req.headers, req.rawBody);
    res.status(r.http);
    res.setHeader("Cache-Control", "no-store");
    return r.body;
  }

  /** One file of a push already accepted. The body is the raw bytes; the signature covers the push nonce and the SHA-256 of the bytes (see the spec). */
  @Public()
  @Post(":code/files")
  async receiveFile(@Param("code") code: string, @Req() req: Request & { body?: unknown }, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.receiveFile(code, req.ip ?? null, req.headers, Buffer.isBuffer(req.body) ? req.body : undefined);
    res.status(r.http);
    res.setHeader("Cache-Control", "no-store");
    return r.body;
  }
}
