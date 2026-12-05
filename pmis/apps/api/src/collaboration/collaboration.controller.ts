import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CollaborationService } from './collaboration.service';

/**
 * FT-35/36/37/40/41/44 (migration 8060): collaboration lane — canvas (mind maps + whiteboards),
 * template gallery, chat channels + calls (off by default), video comments, proposal-only agents
 * (off by default, human approval, no execution door).
 */
@Controller('collaboration')
export class CollaborationController {
  constructor(private readonly svc: CollaborationService) {}

  @Get('settings')
  @Header('Cache-Control', 'no-store')
  settings() {
    return this.svc.settings();
  }

  /** Admin only: flip a feature switch (calls / autonomous_agents default off). */
  @Put('settings/:key')
  saveSetting(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.saveSetting(key, body);
  }

  @Get('canvas')
  @Header('Cache-Control', 'no-store')
  canvasList() {
    return this.svc.canvasList();
  }

  @Post('canvas')
  canvasCreate(@Req() req: Request, @Body() body: unknown) {
    return this.svc.canvasSave(undefined, req.header('if-match'), body);
  }

  @Put('canvas/:id')
  canvasSave(@Param('id') id: string, @Req() req: Request, @Body() body: unknown) {
    return this.svc.canvasSave(id, req.header('if-match'), body);
  }

  @Post('canvas/:id/members')
  @HttpCode(200)
  canvasMember(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.canvasMember(id, body);
  }

  @Delete('canvas/:id')
  canvasDelete(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.canvasDelete(id, body);
  }

  @Get('gallery')
  @Header('Cache-Control', 'no-store')
  galleryList() {
    return this.svc.galleryList();
  }

  @Post('gallery')
  galleryCreate(@Req() req: Request, @Body() body: unknown) {
    return this.svc.gallerySave(undefined, req.header('if-match'), body);
  }

  @Put('gallery/:id')
  gallerySave(@Param('id') id: string, @Req() req: Request, @Body() body: unknown) {
    return this.svc.gallerySave(id, req.header('if-match'), body);
  }

  @Post('gallery/:id/instantiate')
  @HttpCode(200)
  galleryInstantiate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.galleryInstantiate(id, body);
  }

  @Get('channels')
  @Header('Cache-Control', 'no-store')
  channelList() {
    return this.svc.channelList();
  }

  @Post('channels')
  channelCreate(@Body() body: unknown) {
    return this.svc.channelSave(undefined, body);
  }

  @Put('channels/:id')
  channelSave(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.channelSave(id, body);
  }

  @Post('channels/:id/join')
  @HttpCode(200)
  channelJoin(@Param('id') id: string) {
    return this.svc.channelJoin(id);
  }

  @Get('channels/:id/messages')
  @Header('Cache-Control', 'no-store')
  channelMessages(@Param('id') id: string) {
    return this.svc.channelMessages(id);
  }

  @Post('channels/:id/messages')
  channelMessagePost(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.channelMessagePost(id, body);
  }

  /** Refused (409) while the calls switch is off; no provider is contacted by this code. */
  @Post('channels/:id/calls')
  callStart(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.callStart(id, body);
  }

  @Post('calls/:id/end')
  @HttpCode(200)
  callEnd(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.callEnd(id, body);
  }

  @Get('video-comments')
  @Header('Cache-Control', 'no-store')
  videoComments(@Query('media_ref') mediaRef: string) {
    return this.svc.videoComments(mediaRef ?? '');
  }

  @Post('video-comments')
  videoCommentSave(@Body() body: unknown) {
    return this.svc.videoCommentSave(body);
  }

  @Post('video-comments/:id/resolve')
  @HttpCode(200)
  videoCommentResolve(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.videoCommentResolve(id, body);
  }

  @Get('agents')
  @Header('Cache-Control', 'no-store')
  agentList() {
    return this.svc.agentList();
  }

  /** Admin only; enabling is refused while the autonomous_agents switch is off. */
  @Post('agents')
  agentCreate(@Req() req: Request, @Body() body: unknown) {
    return this.svc.agentSave(undefined, req.header('if-match'), body);
  }

  @Put('agents/:id')
  agentSave(@Param('id') id: string, @Req() req: Request, @Body() body: unknown) {
    return this.svc.agentSave(id, req.header('if-match'), body);
  }

  /** Proposal only: creates a pending proposal for human decision; executes nothing. */
  @Post('agents/:id/proposals')
  proposalCreate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.proposalCreate(id, body);
  }

  /** Admin decision; approval records the decision and executes nothing. */
  @Post('proposals/:id/decide')
  @HttpCode(200)
  proposalDecide(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.proposalDecide(id, body);
  }
}
