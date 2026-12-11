import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res, StreamableFile, UploadedFile as Upload, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { XLSX_MIME } from '../templates/templates.service';
import { UploadInterceptor, type UploadedFile } from '../templates/upload.interceptor';
import { downloadHeaders } from '../documents/naming';
import { StaffRegistryService } from './staff-registry.service';

type Json = Record<string, unknown>;

/**
 * Contract `staff-registry` (0.15.56, migration 0142; directory 0.15.9154, migration 9154): the hover card, the field-visibility settings, the edit of a row, and
 * the employee directory (every signed-in employee, visibility applied). The visibility and directory routes come first,
 * so `visibility` and `directory` are never read as an employee ID. 9102 added the admin list and create; 9103 completes B16 with
 * deactivate/reactivate, bulk deactivation and the TPL-STAFF import (template download, preview, apply).
 * Every route is administrator-only except the card, and the database doors decide again inside.
 */
@Controller('staff-registry')
export class StaffRegistryController {
  constructor(private readonly svc: StaffRegistryService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  /** GET /staff-registry (9102): the admin list, paged and filtered. Declared before `:employee_id` so the bare path is never read as an ID. */
  @Get()
  async list(@Query() query: unknown): Promise<Json> {
    return this.svc.list(query);
  }

  /** POST /staff-registry (9102): one new row, ETag of version 1. */
  @Post()
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.create(auth, body));
  }

  @Get('visibility')
  async visibility(@Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.visibility());
  }

  @Put('visibility')
  async setVisibility(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.setVisibility(auth, ifMatch, body));
  }

  /** GET /staff-registry/directory (REP2-F2) */
  @Get('directory')
  async directory(@Query() q: Record<string, unknown>): Promise<Json> {
    return this.svc.directory(q);
  }

  /** POST /staff-registry/bulk-deactivate (9103): literal route before `:employee_id`, one step-up for the batch. */
  @Post('bulk-deactivate')
  @HttpCode(200)
  async bulkDeactivate(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Json> {
    return this.svc.bulkDeactivate(auth, body);
  }

  /** GET /staff-registry/import/template (9103): the issued TPL-STAFF workbook. */
  @Get('import/template')
  async importTemplate(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { buffer, fileName } = await this.svc.importTemplate();
    downloadHeaders(res, { name: fileName, contentType: XLSX_MIME });
    return new StreamableFile(buffer);
  }

  /** POST /staff-registry/import (9103): multipart TPL-STAFF; mode=preview diffs, mode=apply imports valid rows. */
  @Post('import')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  async importStaff(
    @Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Body() body: unknown, @Req() req: Request & { id?: string },
  ): Promise<Json> {
    return this.svc.importStaff(auth, file, body, req.id);
  }

  @Get(':employee_id')
  async card(@Param('employee_id') employeeId: string, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.card(employeeId));
  }

  @Patch(':employee_id')
  async update(
    @Auth() auth: AuthContext,
    @Param('employee_id') employeeId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.update(auth, employeeId, ifMatch, body));
  }

  /** POST /staff-registry/{employee_id}/deactivate (9103): never deleted; the linked account is disabled too. */
  @Post(':employee_id/deactivate')
  @HttpCode(200)
  async deactivate(
    @Auth() auth: AuthContext,
    @Param('employee_id') employeeId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.setStatus(auth, employeeId, 'inactive', ifMatch, body));
  }

  /** POST /staff-registry/{employee_id}/reactivate (9103): registry-only; the account is re-enabled in Users. */
  @Post(':employee_id/reactivate')
  @HttpCode(200)
  async reactivate(
    @Auth() auth: AuthContext,
    @Param('employee_id') employeeId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.setStatus(auth, employeeId, 'active', ifMatch, body));
  }
}
