import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DocumentTextService } from './document-text.service';

const ocrBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean().optional(),
  langs: z.string().max(80).optional(),
  max_pages: z.number().int().optional(),
  max_mb: z.number().int().optional(),
  batch: z.number().int().optional(),
}).strict();

/**
 * Settings > Documents > Search index (contract 0.15.104, tag documents). System Admin only: counts of the files whose text is searchable.
 * ENG-14 (0.15.1471): the same page shows the OCR counts and settings, and `PUT .../ocr` saves the OCR setting (reason, If-Match, audited).
 */
@Controller('admin/document-search-index')
export class DocumentTextController {
  constructor(private readonly text: DocumentTextService) {}

  @Get()
  status(@Auth() auth: AuthContext) {
    return this.text.status(auth);
  }

  @Put('ocr')
  async saveOcr(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(ocrBody, raw);
    const r = await this.text.saveOcr(auth, version, patch, reason);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }
}
