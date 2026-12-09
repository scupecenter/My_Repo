import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ConfigVersionsService } from './config-versions.service';

/**
 * U-11 (migration 3952): one draft, publish, archive and restore contract for configuration kinds without their own version table. System Admin or
 * admin.settings. Writes need If-Match with the head_version last read (428 when missing, 412 when stale).
 */
@Controller('settings/config-versions')
export class ConfigVersionsController {
  constructor(private readonly svc: ConfigVersionsService) {}

  @Get()
  catalogue(@Query() q: unknown) {
    return this.svc.catalogue(q);
  }

  @Get(':kind/:key')
  list(@Param('kind') kind: string, @Param('key') key: string) {
    return this.svc.list(kind, key);
  }

  @Get(':kind/:key/diff')
  diff(@Param('kind') kind: string, @Param('key') key: string, @Query() q: unknown) {
    return this.svc.diff(kind, key, q);
  }

  @Get(':kind/:key/versions/:version')
  get(@Param('kind') kind: string, @Param('key') key: string, @Param('version') version: string) {
    return this.svc.get(kind, key, version);
  }

  @Put(':kind/:key/draft')
  @HttpCode(200)
  draft(@Param('kind') kind: string, @Param('key') key: string, @Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.draft(kind, key, body, ifMatch);
  }

  @Post(':kind/:key/publish')
  @HttpCode(200)
  publish(@Param('kind') kind: string, @Param('key') key: string, @Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.publish(kind, key, body, ifMatch);
  }

  @Post(':kind/:key/discard')
  @HttpCode(200)
  discard(@Param('kind') kind: string, @Param('key') key: string, @Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.discard(kind, key, body, ifMatch);
  }

  @Post(':kind/:key/restore')
  @HttpCode(200)
  restore(@Param('kind') kind: string, @Param('key') key: string, @Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.restore(kind, key, body, ifMatch);
  }
}
