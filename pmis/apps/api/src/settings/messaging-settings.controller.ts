import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { MessagesService } from '../messages/messages.service';
import { ConnectAskService } from '../connect-ask/connect-ask.service';

/** Settings > Messaging (M1, 8056): the open-messaging switch and every option of it. */
@Controller()
export class MessagingSettingsController {
  constructor(private readonly messages: MessagesService, private readonly ask: ConnectAskService) {}

  @Get('settings/messaging-features')
  async messagingSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.settingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Reactions (8067). */
  @Get('settings/messaging-reactions')
  async reactionsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.reactionsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/messaging-reactions')
  async setReactionsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setReactionsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Search (8068). */
  @Get('settings/connect-search')
  async connectSearchSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.connectSearchSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Pins (8069). */
  @Get('settings/connect-pins')
  async connectPinsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.pinsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-pins')
  async setConnectPinsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setPinsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Channel threads (8071). */
  @Get('settings/connect-channel-threads')
  async connectChannelThreadsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.channelThreadsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-channel-threads')
  async setConnectChannelThreadsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setChannelThreadsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Presence (8072). */
  @Get('settings/connect-presence')
  async connectPresenceSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.connectPresenceSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-presence')
  async setConnectPresenceSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setConnectPresenceSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Link previews (8074). */
  @Get('settings/connect-link-previews')
  async connectLinkPreviewsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.linkPreviewsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-link-previews')
  async setConnectLinkPreviewsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setLinkPreviewsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > External channels (8078). */
  @Get('settings/connect-external-channels')
  async connectExternalSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.externalSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-external-channels')
  async setConnectExternalSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setExternalSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Ask (8080). */
  @Get('settings/connect-ask')
  async connectAskSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.ask.settingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-ask')
  async setConnectAskSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.ask.setSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > Connect > Drafts (8077). */
  @Get('settings/connect-drafts')
  async connectDraftsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.draftsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-drafts')
  async setConnectDraftsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setDraftsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-search')
  async setConnectSearchSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setConnectSearchSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/messaging-features')
  async setMessagingSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
