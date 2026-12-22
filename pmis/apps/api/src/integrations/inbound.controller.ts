import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth, Public } from "../auth/decorators";
import { InboundService } from "./inbound.service";

/** Inbound integrations, admin Settings > Integrations (contract tag `settings`, 0.15.4084, links review gap 12). */
@Controller("settings/integrations/inbound")
export class InboundAdminController {
  constructor(private readonly svc: InboundService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Post("sources")
  @HttpCode(200)
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSource(auth, undefined, null, body);
  }

  @Put("sources/:id")
  update(@Auth() auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    const m = ifMatch ? /^"?(\d+)"?$/.exec(ifMatch.trim()) : null;
    return this.svc.saveSource(auth, id, m ? Number(m[1]) : null, body);
  }

  @Post("sources/:id/archive")
  archive(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.archive(auth, id, body);
  }

  @Post("sources/:id/keys")
  @HttpCode(200)
  addKey(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader("Cache-Control", "no-store");
    return this.svc.addKey(auth, id, body);
  }

  @Post("keys/:keyId/revoke")
  revoke(@Auth() auth: AuthContext, @Param("keyId") keyId: string, @Body() body: unknown) {
    return this.svc.revokeKey(auth, keyId, body);
  }

  @Get("sources/:id/requests")
  requests(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.requests(auth, id);
  }

  @Post("requests/:id/retry")
  retry(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.retry(auth, id, body);
  }

  @Put("sources/:id/retry-policy")
  saveRetryPolicy(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveRetryPolicy(auth, id, body);
  }

  @Put("sources/:id/pull")
  savePull(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.savePull(auth, id, body);
  }

  @Post("sources/:id/mode")
  @HttpCode(200)
  mode(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.setMode(auth, id, body);
  }

  @Get("sources/:id/proposals")
  proposals(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.proposals(auth, id);
  }

  @Post("proposals/:id/decide")
  @HttpCode(200)
  decide(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.decide(auth, id, body);
  }

  @Get("sources/:id/files")
  files(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.files(auth, id);
  }

  @Post("files/:id/attach")
  @HttpCode(200)
  attach(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.attachFile(auth, id, body);
  }

  @Post("files/:id/discard")
  @HttpCode(200)
  discard(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.discardFile(auth, id, body);
  }

  @Put("sources/:id/framework")
  saveFramework(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveFramework(auth, id, body);
  }

  @Put("keys/:keyId")
  updateKey(@Auth() auth: AuthContext, @Param("keyId") keyId: string, @Body() body: unknown) {
    return this.svc.updateKey(auth, keyId, body);
  }

  @Delete("keys/:keyId")
  deleteKey(@Auth() auth: AuthContext, @Param("keyId") keyId: string, @Body() body: unknown) {
    return this.svc.deleteKey(auth, keyId, body);
  }

  @Post("sources/:id/test-send")
  @HttpCode(200)
  testSend(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.testSend(auth, id, body);
  }

  @Post("sources/:id/preview")
  @HttpCode(200)
  preview(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.preview(auth, id, body);
  }
}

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
