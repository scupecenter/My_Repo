import { Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { FollowService } from './follow.service';

@Controller()
export class FollowController {
  constructor(private readonly svc: FollowService) {}

  @Put('sites/:id/follow')
  @HttpCode(200)
  followSite(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followSite(auth, id);
  }

  @Delete('sites/:id/follow')
  @HttpCode(204)
  unfollowSite(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowSite(auth, id);
  }

  @Put('registers/:key/records/:id/follow')
  @HttpCode(200)
  followRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.svc.followRecord(auth, key, id);
  }

  @Delete('registers/:key/records/:id/follow')
  @HttpCode(204)
  unfollowRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.svc.unfollowRecord(auth, key, id);
  }

  @Put('snags/:id/follow')
  @HttpCode(200)
  followSnag(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followItem(auth, 'snag', id);
  }

  @Delete('snags/:id/follow')
  @HttpCode(204)
  unfollowSnag(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowItem(auth, 'snag', id);
  }

  @Put('issues/:id/follow')
  @HttpCode(200)
  followIssue(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followItem(auth, 'issue', id);
  }

  @Delete('issues/:id/follow')
  @HttpCode(204)
  unfollowIssue(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowItem(auth, 'issue', id);
  }

  @Put('risks/:id/follow')
  @HttpCode(200)
  followRisk(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followItem(auth, 'risk', id);
  }

  @Delete('risks/:id/follow')
  @HttpCode(204)
  unfollowRisk(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowItem(auth, 'risk', id);
  }

  @Put('tasks/:id/follow')
  @HttpCode(200)
  followTask(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followItem(auth, 'task', id);
  }

  @Delete('tasks/:id/follow')
  @HttpCode(204)
  unfollowTask(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowItem(auth, 'task', id);
  }

  @Put('document-slots/:id/follow')
  @HttpCode(200)
  followDocument(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.followItem(auth, 'document', id);
  }

  @Delete('document-slots/:id/follow')
  @HttpCode(204)
  unfollowDocument(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unfollowItem(auth, 'document', id);
  }

  @Get('me/follows')
  mine(@Auth() auth: AuthContext) {
    return this.svc.mine(auth);
  }
}
