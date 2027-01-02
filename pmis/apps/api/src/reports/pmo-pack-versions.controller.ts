import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { parse } from '../common/zod';
import { z } from 'zod';
import { downloadHeaders } from '../documents/naming';
import { PackVersionsService } from './pmo-pack-versions.service';

/** C1-9 (migration 10300): the version register and archive of scheduled PMO packs. */
@Controller('reports/packs')
export class PackVersionsController {
  constructor(private readonly packs: PackVersionsService) {}

  @Get('versions')
  listVersions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.packs.listVersions(auth, q);
  }

  @Post('versions')
  @HttpCode(201)
  record(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.packs.record(auth, body);
  }

  @Get('compare')
  compare(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.packs.compare(auth, q);
  }

  @Get('archive')
  archive(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.packs.archive(auth, q);
  }

  @Get('versions/:packKey/:version')
  getVersion(@Auth() auth: AuthContext, @Param('packKey') packKey: string, @Param('version') version: string) {
    return this.packs.getVersion(auth, packKey, parse(z.coerce.number().int().min(1), version));
  }

  /** The preserved snapshot of an archived pack, as a download; the file in its original format is re-issued by re-sending the pack. */
  @Get('archive/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const row = await this.packs.archiveVersion(auth, id);
    downloadHeaders(res, { name: `pack-${row.pack_key}-v${row.version_no}.json`, contentType: 'application/json' });
    return row.snapshot ?? {};
  }

  @Post('archive/:id/resend')
  resend(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.packs.resend(auth, id, body);
  }
}
