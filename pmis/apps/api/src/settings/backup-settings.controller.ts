import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { parseLimit } from "../common/cursor";
import { BackupSettingsService } from "./backup-settings.service";
import { BackupActivationService } from "./backup-activation.service";
import { RestoreDrillGuard } from "./restore-drill.guard";

/**
 * Settings > Data > Backup: the base-backup status, the activation settings (destination,
 * schedule, retention, sealed S3 secret, test, enable/disable, wipe, run now) and the actual
 * restore drill (verify an uploaded pg_dump archive, restore it into a scratch database).
 * Restore archives stream to a private temporary file on disk, never into memory: the
 * 2 GB limit must not become a 2 GB heap allocation.
 */
const restoreUpload = () => FileInterceptor("file", {
  storage: diskStorage({
    destination: tmpdir(),
    filename: (_req, _file, cb) => cb(null, `sham-restore-${randomUUID()}.dump`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 1, fields: 5, parts: 8 },
});
@Controller("settings/backup")
export class BackupSettingsController {
  constructor(
    private readonly svc: BackupSettingsService,
    private readonly activation: BackupActivationService,
  ) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("activation")
  async getActivation(@Res({ passthrough: true }) res: Response) {
    const r = await this.activation.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("activation")
  async putActivation(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.activation.put(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("activation/test")
  @HttpCode(200)
  testActivation(@Body() body: unknown) { return this.activation.test(body); }

  @Post("activation/run")
  @HttpCode(200)
  runActivation(@Body() body: unknown) { return this.activation.runNow(body); }

  @Post("activation/sync")
  @HttpCode(200)
  syncActivation(@Body() body: unknown) { return this.activation.syncObjects(body); }

  @Get("activation/objects")
  listActivationObjects(@Query("limit") limit?: string, @Query("offset") offset?: string) {
    return this.activation.listObjects(
      limit === undefined ? 100 : parseLimit(limit, 1000),
      offset === undefined ? 0 : Number(offset));
  }

  @Delete("activation")
  deleteActivation(@Body() body: unknown) { return this.activation.deleteConnection(body); }

  @Post("activation/delete")
  @HttpCode(200)
  deleteActivationAlias(@Body() body: unknown) { return this.activation.deleteConnection(body); }

  @Post("activation/drill/enable")
  @HttpCode(200)
  enableDrill(@Body() body: unknown) { return this.activation.enableRestoreDrill(body); }

  @Post("restore/test")
  @HttpCode(200)
  @UseInterceptors(restoreUpload())
  restoreTest(@UploadedFile() file: { path: string; size: number } | undefined) { return this.activation.restoreTest(file); }

  @Get("archiving")
  archiving() { return this.activation.archiving(); }

  @Put("archiving/:domain")
  saveArchiving(@Param("domain") domain: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.activation.saveArchiving(domain, ifMatch, body);
  }

  @Post("archiving/:domain/test")
  @HttpCode(200)
  testArchiving(@Param("domain") domain: string) { return this.activation.testArchiving(domain); }

  @Post("archiving/:domain/run")
  @HttpCode(200)
  runArchiving(@Param("domain") domain: string, @Body() body: unknown) { return this.activation.runArchiving(domain, body); }

  @Post("archiving/:domain/reset")
  @HttpCode(200)
  resetArchiving(@Param("domain") domain: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.activation.resetArchiving(domain, ifMatch, body);
  }

  @Post("restore/run")
  @HttpCode(200)
  // Guards run before interceptors in Nest, so RestoreDrillGuard refuses (permission,
  // CREATEDB, a drill already running) before FileInterceptor streams any upload byte.
  @UseGuards(RestoreDrillGuard)
  @UseInterceptors(restoreUpload())
  restoreRun(@UploadedFile() file: { path: string; size: number } | undefined, @Body() body: unknown) {
    return this.activation.restoreRun(file, body);
  }

  @Post("restore/live")
  @HttpCode(200)
  @UseInterceptors(restoreUpload())
  restoreLive(@UploadedFile() file: { path: string; size: number } | undefined, @Body() body: unknown) {
    return this.activation.restoreLive(file, body);
  }
}
