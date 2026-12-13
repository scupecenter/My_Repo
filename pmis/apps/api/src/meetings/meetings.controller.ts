import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MeetingDto, MeetingsService, MeetingSummaryDto, MyPresenceDto, PresenceMap, SiteMeetingSummary, SiteMeetingView } from './meetings.service';

// M3 (2120): meetings in Connect.
@Controller()
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get('meetings/features')
  features(): Promise<Record<string, unknown>> {
    return this.meetings.features();
  }

  // Availability read for pickers (declared before :id so it is not read as a meeting id). The M7
  // availability status ships with M3; edit-presence lives under /presence/editing (0345), untouched.
  @Get('meetings/presence')
  presenceOf(@Auth() auth: AuthContext, @Query('users') users?: string | string[]): Promise<PresenceMap> {
    const ids = Array.isArray(users) ? users : typeof users === 'string' ? users.split(',') : [];
    return this.meetings.presenceOf(auth, ids);
  }

  // 2121: the site-level minutes reads (declared before :id so "site" is not read as a meeting id). Any site viewer;
  // every read writes one audit row (owner decision 2026-12-03).
  @Get('meetings/site/:siteId/minutes')
  siteMinutes(@Param('siteId') siteId: string): Promise<{ items: SiteMeetingSummary[] }> {
    return this.meetings.siteList(siteId);
  }

  @Get('meetings/:id/site-view')
  siteView(@Param('id') id: string): Promise<SiteMeetingView> {
    return this.meetings.siteView(id);
  }

  @Get('meetings')
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>): Promise<{ items: MeetingSummaryDto[]; page: { limit: number; next_cursor: string | null } }> {
    return this.meetings.list(auth, query);
  }

  @Post('meetings')
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.create(auth, body);
  }

  @Get('meetings/:id')
  get(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MeetingDto> {
    return this.meetings.get(auth, id);
  }

  @Patch('meetings/:id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.update(auth, id, ifMatch, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.cancel(auth, id, body);
  }

  @Post('meetings/:id/respond')
  @HttpCode(200)
  respond(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.respond(auth, id, body);
  }

  @Put('meetings/:id/minutes')
  @HttpCode(200)
  setMinutes(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.setMinutes(auth, id, ifMatch, body);
  }

  @Post('meetings/:id/decisions')
  @HttpCode(201)
  addDecision(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MeetingDto> {
    return this.meetings.addDecision(auth, id, body);
  }

  @Post('meetings/decisions/:id/task')
  @HttpCode(204)
  async linkTask(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.meetings.linkTask(auth, id, body);
  }

  // The M7 availability status, shipped with M3 so the participant picker can show it.
  @Put('me/presence')
  @HttpCode(204)
  async setPresence(@Auth() auth: AuthContext, @Body() body: unknown): Promise<void> {
    await this.meetings.setPresence(auth, body);
  }

  /** 8072: the presence heartbeat (tab activity + ~30s while visible). */
  @Post('me/presence/touch')
  @HttpCode(204)
  async touchPresence(@Auth() auth: AuthContext): Promise<void> {
    await this.meetings.touchPresence(auth);
  }

  @Get('me/presence')
  myPresence(@Auth() auth: AuthContext): Promise<MyPresenceDto> {
    return this.meetings.myPresence(auth);
  }

  @Put('me/presence/settings')
  @HttpCode(204)
  async setPresencePrefs(@Auth() auth: AuthContext, @Body() body: unknown): Promise<void> {
    await this.meetings.setPresencePrefs(auth, body);
  }

  @Post('me/presence/touch')
  @HttpCode(204)
  async touchPresence(@Auth() auth: AuthContext): Promise<void> {
    await this.meetings.touchPresence(auth);
  }
}
