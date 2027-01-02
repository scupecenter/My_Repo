import { Body, Controller, Get, Headers, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ClientBrandingPublicDto, ClientSetupDto, ClientSetupService, ClientTrialDto, SystemFooterDto } from './client-setup.service';

/** Contract `settings` (0.15.10860, migration 10860; footer 0.15.12230, migration 12230): Settings > Client Setup. */
@Controller('settings/client-setup')
export class ClientSetupController {
  constructor(private readonly svc: ClientSetupService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<ClientSetupDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.branding.version + r.trial.version));
    return r;
  }

  @Put('branding')
  async setBranding(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ClientSetupDto> {
    const r = await this.svc.setBranding(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.branding.version));
    return r;
  }

  @Put('trial')
  async setTrial(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ClientSetupDto> {
    const r = await this.svc.setTrial(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.trial.version));
    return r;
  }

  @Get('footer')
  async footer(@Res({ passthrough: true }) res: Response): Promise<SystemFooterDto> {
    const r = await this.svc.footer();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('footer')
  async setFooter(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SystemFooterDto> {
    const r = await this.svc.setFooter(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('trial/status')
  trialStatus(): Promise<ClientTrialDto> {
    return this.svc.trialStatus();
  }
}

/** 10860: the public read (no session) of the client branding for the sign-in page. Rate limited per address. */
@Controller('ui/public')
export class ClientBrandingPublicController {
  constructor(private readonly svc: ClientSetupService) {}

  @Public()
  @Get('client-branding')
  async branding(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ClientBrandingPublicDto> {
    const r = await this.svc.publicBranding(req.ip ?? null);
    res.setHeader('ETag', etagHeader(r.version));
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  /** 12230: the standard footer for sign-in and the built-in legal pages. Identifier/year are derived, never set. */
  @Public()
  @Get('system-footer')
  async systemFooter(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SystemFooterDto> {
    const r = await this.svc.publicFooter(req.ip ?? null);
    res.setHeader('ETag', etagHeader(r.version));
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }
}
