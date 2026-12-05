import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DocumentTextService } from './document-text.service';

/** Settings > Documents > Search index (contract 0.15.104, tag documents). System Admin only: counts of the files whose text is searchable. */
@Controller('admin/document-search-index')
export class DocumentTextController {
  constructor(private readonly text: DocumentTextService) {}

  @Get()
  status(@Auth() auth: AuthContext) {
    return this.text.status(auth);
  }

  /** The System Admin OCR switch (contract 0.15.892): on, the background pass reads scanned image files with OCR. Off by default; a reason and If-Match, audited. */
  @Put('ocr-enabled')
  async setOcrEnabled(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.text.setOcrEnabled(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader((r as { version?: number }).version ?? 0));
    return r;
  }

  /** The OCR options (contract 0.15.8036): languages, pages per file, size cap, files per run. Same setting and If-Match as the switch; a reason, audited. */
  @Put('ocr-options')
  async setOcrOptions(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.text.setOcrOptions(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader((r as { version?: number }).version ?? 0));
    return r;
  }
}
