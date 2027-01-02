import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { SecurityLocksDto, SecurityLocksService } from '../security/security-locks.service';
import { SecurityOptionsService } from '../security/security-options.service';
import { HttpSecuritySettingsService } from '../security/http-security-settings.service';

/** Contract `settings` (0.15.190, migration 0290): GET and PUT /settings/security-locks, the admin lock keys.
 * The scan/page-policy options (1121 + item 1) and the browser headers/CORS/production-guard settings
 * (SEC27-05..08) ride this same door instead of new routes: GET ?view=options|http reads them, and a PUT
 * body carrying exactly one of security_options / security_http / security_options_rescan writes or
 * rescans them, each delegating unchanged (permission, step-up, If-Match/ETag and audit identical). */
@Controller('settings/security-locks')
export class SecurityLocksController {
  constructor(
    private readonly svc: SecurityLocksService,
    private readonly options: SecurityOptionsService,
    private readonly http: HttpSecuritySettingsService,
  ) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Query('view') view: string | undefined, @Res({ passthrough: true }) res: Response): Promise<unknown> {
    if (view === 'options') {
      const r = await this.options.get(auth);
      res.setHeader('ETag', etagHeader(r.version));
      return r;
    }
    if (view === 'http') {
      const r = await this.http.get(auth);
      res.setHeader('ETag', etagHeader(r.version));
      return r;
    }
    if (view !== undefined && view !== '')
      throw problems.validation([{ path: '/view', code: 'invalid', message: 'view is options or http.' }]);
    const r: SecurityLocksDto = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<unknown> {
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const folded = ['security_options', 'security_http', 'security_options_rescan'].filter((k) => k in b);
    if (folded.length > 1)
      throw problems.validation([{ path: '/', code: 'invalid', message: 'Send exactly one of security_options, security_http or security_options_rescan.' }]);
    if (folded.length === 1) {
      const key = folded[0]!;
      if (Object.keys(b).length !== 1)
        throw problems.validation([{ path: '/', code: 'invalid', message: `A ${key} write carries only the ${key} object.` }]);
      if (key === 'security_options_rescan') return this.options.rescanNow(auth, b[key]);
      const r = key === 'security_options'
        ? await this.options.set(auth, ifMatch, b[key])
        : await this.http.set(auth, ifMatch, b[key]);
      res.setHeader('ETag', etagHeader(r.version));
      return r;
    }
    const r: SecurityLocksDto = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
