import { Controller, Get, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { BackupSettingsService } from "./backup-settings.service";

/**
 * Settings > Data > Backup: read-only status of the base backup and its optional Drive copy
 * (settings-completeness audit P14, gap 12; contract tag `settings`). No write: the Drive settings are edited in
 * Settings > Data > System values, and the schedule and the retention live on the server.
 */
@Controller("settings/backup")
export class BackupSettingsController {
  constructor(private readonly svc: BackupSettingsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
