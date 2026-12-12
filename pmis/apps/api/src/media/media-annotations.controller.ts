import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MediaAnnotationsService } from './media-annotations.service';

/**
 * Image/PDF proofing (FT-13, contract 0.15.4266): pinned annotations on stored media that become actionable subtasks,
 * with approval rounds. Video is not annotated (FT-44).
 */
@Controller('media/annotations')
export class MediaAnnotationsController {
  constructor(private readonly svc: MediaAnnotationsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.get(auth, id);
  }

  @Post()
  @HttpCode(201)
  add(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.add(auth, body);
  }

  @Post(':id/decide')
  @HttpCode(200)
  decide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.decide(auth, id, body);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.resolve(auth, id, body);
  }

  @Post(':id/link-task')
  @HttpCode(200)
  linkTask(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.linkTask(auth, id, body);
  }
}
