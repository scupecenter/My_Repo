import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { parse } from '../../common/zod';
import { StorageConnectorService } from './storage-connector.service';

/**
 * Storage connector operations (package 27: S3 / MinIO; package 50: Azure
 * Blob / Google Cloud Storage / WebDAV; package 59: FTP / SFTP), under the
 * central framework routes. The same routes serve every driver. Every operation re-proves the smoke
 * gate fingerprint + freshness in the service and is delivery-logged; the
 * database doors enforce admin.settings and forced RLS.
 */
const reason = z.string().trim().min(3).max(1000);
const objectKey = z.string().trim().min(1).max(1024)
  .refine((v) => !v.startsWith('/') && !v.split('/').some((c) => c === '' || c === '.' || c === '..'),
    'A safe object key.');
const listBody = z.object({ prefix: z.string().trim().max(512).default(''), reason }).strict();
const putBody = z.object({
  object_key: objectKey,
  content_base64: z.string().min(1).max(16 * 1024 * 1024),
  content_type: z.string().trim().max(200)
    .regex(/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(\s*;\s*[A-Za-z0-9!#$&^_.+-]+=[A-Za-z0-9!#$&^_.+\-"]+)*$/,
      'A media type.')
    .default('application/octet-stream'),
  metadata: z.record(z.string().regex(/^[a-z0-9-]{1,64}$/), z.string().max(1024)).default({}),
  reason,
}).strict();
const keyBody = z.object({ object_key: objectKey, reason }).strict();
const copyBody = z.object({ source_key: objectKey, target_key: objectKey, reason }).strict();
const reasonBody = z.object({ reason }).strict();

@Controller('settings/integrations/connections/:key/storage')
export class StorageConnectorController {
  constructor(private readonly svc: StorageConnectorService) {}

  @Post('list')
  @HttpCode(200)
  list(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(listBody, body);
    return this.svc.list(key, b.prefix, b.reason);
  }

  @Post('put')
  @HttpCode(200)
  put(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(putBody, body);
    return this.svc.put(key, b.object_key, Buffer.from(b.content_base64, 'base64'),
      b.content_type, b.metadata, b.reason);
  }

  @Post('head')
  @HttpCode(200)
  head(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(keyBody, body);
    return this.svc.head(key, b.object_key, b.reason);
  }

  @Post('delete')
  @HttpCode(200)
  remove(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(keyBody, body);
    return this.svc.remove(key, b.object_key, b.reason);
  }

  @Post('copy')
  @HttpCode(200)
  copy(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(copyBody, body);
    return this.svc.copy(key, b.source_key, b.target_key, b.reason);
  }

  @Post('inbound-sync')
  @HttpCode(200)
  inboundSync(@Param('key') key: string, @Body() body: unknown) {
    const b = parse(reasonBody, body);
    return this.svc.inboundSync(key, b.reason);
  }

  @Get('objects')
  @Header('Cache-Control', 'no-store')
  objects(@Param('key') key: string, @Query('after') after?: string, @Query('limit') limit?: string) {
    const parsedLimit = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    return this.svc.objects(key, after?.trim() ? after.trim() : null, parsedLimit);
  }
}
