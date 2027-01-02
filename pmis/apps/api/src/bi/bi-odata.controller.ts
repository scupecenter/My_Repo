import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { BiODataService } from './bi-odata.service';
import { ODataError } from './odata';

const ODATA_JSON = 'application/json;odata.metadata=minimal';
/** The same value as API_PREFIX in app.factory.ts plus this controller's path; repeated here so this controller does not import the app factory (an import cycle). */
const BASE_PATH = '/api/v1/bi/odata';

/**
 * The OData v4 read-only layer of the BI feed (migration 1701, docs/spec/bi-feed.md, step 4). A token with the scope reports:bi_read reaches only /bi
 * (see auth/token-routes.ts). Query errors answer 400 in the OData error shape, not problem+json (the OData clients read that); everything else, the gate
 * included, goes to the global problem filter as usual.
 */
@Controller('bi/odata')
export class BiODataController {
  constructor(private readonly svc: BiODataService) {}

  @Get()
  async serviceDocument(@Auth() auth: AuthContext, @Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      this.json(res, await this.svc.serviceDocument(auth, this.base(req), req.get('x-bi-odata-secret')));
    } catch (e) { this.fail(res, e); }
  }

  @Get('$metadata')
  async metadata(@Auth() auth: AuthContext, @Res() res: Response): Promise<void> {
    try {
      res.status(200).setHeader('Content-Type', 'application/xml').setHeader('OData-Version', '4.0').send(await this.svc.metadata(auth));
    } catch (e) { this.fail(res, e); }
  }

  @Get(':set')
  async entitySet(@Auth() auth: AuthContext, @Param('set') set: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      this.json(res, await this.svc.entitySet(auth, set, query ?? {}, this.base(req)));
      if (set === '$metadata') {
        res.status(200).setHeader('Content-Type', 'application/xml').setHeader('OData-Version', '4.0').send(await this.svc.metadata(auth, req.get('x-bi-odata-secret')));
        return;
      }
      this.json(res, await this.svc.entitySet(auth, set, query ?? {}, this.base(req), req.get('x-bi-odata-secret')));
    } catch (e) { this.fail(res, e); }
  }

  @Get(':set/$count')
  async count(@Auth() auth: AuthContext, @Param('set') set: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      res.status(200).setHeader('Content-Type', 'text/plain').setHeader('OData-Version', '4.0').send(await this.svc.count(auth, set, query ?? {}, req.get('x-bi-odata-secret')));
    } catch (e) { this.fail(res, e); }
  }

  private base(req: Request): string {
    return `${req.protocol}://${req.get('host') ?? ''}${BASE_PATH}`;
  }

  private json(res: Response, body: Record<string, unknown>): void {
    res.status(200).setHeader('Content-Type', ODATA_JSON).setHeader('OData-Version', '4.0').json(body);
  }

  private fail(res: Response, e: unknown): void {
    if (e instanceof ODataError) {
      res.status(400).setHeader('Content-Type', ODATA_JSON).setHeader('OData-Version', '4.0').json({ error: { code: e.option, message: e.message } });
      return;
    }
    throw e;
  }
}
