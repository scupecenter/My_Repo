import { ExportAction } from '../security/export-lock';
import { Body, Controller, Get, Headers, Param, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { ExportDoorService } from './export-door.service';

/**
 * Engine unification G (migration 10900, contract 0.15.10900): the one export door. `POST /exports {kind, format?, params?}` starts any export
 * of the kind registry (`GET /exports/kinds`); an async kind answers 202 with its job, a sync kind 200 with
 * the file. `GET /exports` lists the caller's own jobs across kinds, and every async job downloads through the
 * one route `GET /exports/{id}/download`. The existing per-feature endpoints are unchanged.
 */
@Controller('exports')
export class ExportDoorController {
  constructor(private readonly door: ExportDoorService) {}

  @Get('kinds')
  kinds() {
    return this.door.kinds();
  }

  @ExportAction()
  @Post()
  async start(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: Request & { id?: string },
    @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    const r = await this.door.start(auth, body, key, req.id, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
    if (r.mode === 'sync') {
      downloadHeaders(res, { name: r.file.name, contentType: r.file.contentType });
      return r.file.file instanceof StreamableFile ? r.file.file : new StreamableFile(r.file.file);
    }
    res.status(202);
    return r.job;
  }

  /** The caller's own export jobs across every kind, newest first (`?kind=` narrows to one door kind). */
  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.door.list(auth, q);
  }

  @ExportAction()
  @Get(':id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.door.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
