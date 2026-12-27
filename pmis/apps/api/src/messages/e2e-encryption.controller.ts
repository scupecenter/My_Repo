import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { MessageThreadDto } from './messages.service';
import { E2eEncryptionService, E2eChannelKeyDto, E2eDeviceDto, E2eDirectoryUser, E2eIdentity } from './e2e-encryption.service';

/**
 * Connect E2E encryption (migration 9631, contract 0.15.9905; design docs/spec/connect-e2e-trust-model.md as adopted in PR #3806).
 * The key directory and the encrypted message doors. The API only ever sees public keys, certificates and per-device
 * envelopes: no private key is ever sent here, stored, or returned. The plain /messages/threads doors refuse an encrypted
 * thread (the database raises), so an encrypted reply goes through /e2e/replies and a new encrypted thread through /e2e.
 */
@Controller('messages')
export class E2eEncryptionController {
  constructor(private readonly e2e: E2eEncryptionService) {}

  @Get('e2e/identity')
  identity(@Auth() auth: AuthContext): Promise<E2eIdentity> {
    return this.e2e.identityGet(auth);
  }

  @Post('e2e/identity')
  @HttpCode(201)
  createIdentity(@Auth() auth: AuthContext, @Body() body: unknown): Promise<E2eIdentity> {
    return this.e2e.identityCreate(auth, body);
  }

  /** Complete delete of my identity, sealed backup and devices; works while E2E is off. */
  @Delete('e2e/identity')
  deleteIdentity(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ deleted: boolean; devices_deleted: number; has_identity: boolean }> {
    return this.e2e.identityDelete(auth, body);
  }

  @Post('e2e/identity/backup')
  saveBackup(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ saved: boolean }> {
    return this.e2e.identityBackup(auth, body);
  }

  /** My own sealed recovery backup, for the restore flow; only the recovery code on the client opens it. */
  @Get('e2e/identity/backup')
  getBackup(@Auth() auth: AuthContext): Promise<{ has_recovery_backup: boolean; recovery_backup: string | null }> {
    return this.e2e.identityBackupGet(auth);
  }

  @Get('e2e/devices')
  devices(@Auth() auth: AuthContext): Promise<E2eDeviceDto[]> {
    return this.e2e.devicesList(auth);
  }

  @Post('e2e/devices')
  @HttpCode(201)
  registerDevice(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ id: string }> {
    return this.e2e.deviceRegister(auth, body);
  }

  @Post('e2e/devices/:id/approve')
  approveDevice(@Auth() auth: AuthContext, @Param('id') id: string): Promise<{ approved: boolean }> {
    return this.e2e.deviceApprove(auth, id);
  }

  @Post('e2e/devices/:id/revoke')
  revokeDevice(@Auth() auth: AuthContext, @Param('id') id: string): Promise<{ revoked: boolean }> {
    return this.e2e.deviceRevoke(auth, id);
  }

  @Get('e2e/directory')
  directory(@Auth() auth: AuthContext, @Query('user_ids') userIds: string | undefined): Promise<{ users: E2eDirectoryUser[] }> {
    const ids = (userIds ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    return this.e2e.directory(auth, ids);
  }

  @Post('threads/e2e')
  @HttpCode(201)
  startE2e(@Auth() auth: AuthContext, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.e2e.startE2e(auth, body);
  }

  @Post('threads/:id/e2e/upgrade')
  upgrade(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MessageThreadDto> {
    return this.e2e.threadUpgrade(auth, id);
  }

  @Get('threads/:id/e2e/keys')
  keys(@Auth() auth: AuthContext, @Param('id') id: string): Promise<{ versions: E2eChannelKeyDto[] }> {
    return this.e2e.threadKeys(auth, id);
  }

  @Post('threads/:id/e2e/keys')
  distribute(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ version: number }> {
    return this.e2e.keyDistribute(auth, id, body);
  }

  @Post('threads/:id/e2e/replies')
  @HttpCode(201)
  replyE2e(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.e2e.replyE2e(auth, id, body);
  }
}
