import { Body, Controller, Delete, Get, Param, Patch, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PlansService } from './plans.service';

const planUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 + 1024, files: 1, fields: 10, parts: 12 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

/** PM-1 (contract 0.15.2400): plan sheets with snag pins and simple markups (tag plans; default off, the ui.features plan_markup switch). */
@Controller()
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get('sites/:id/plans')
  list(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.plans.list(auth, id);
  }

  @Post('sites/:id/plans')
  @UseInterceptors(planUpload())
  create(@Auth() auth: AuthContext, @Param('id') id: string, @UploadedFile() file: Uploaded, @Body() body: Record<string, unknown> | undefined) {
    return this.plans.create(auth, id, file, body);
  }

  @Get('plans/:id')
  get(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.plans.get(auth, id);
  }

  @Get('plans/:id/file')
  async file(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const f = await this.plans.file(auth, id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(f.stream);
  }

  @Delete('plans/:id')
  archive(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.archive(auth, id, body);
  }

  @Post('plans/:id/pins')
  setPin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.setPin(auth, id, body);
  }

  @Patch('pins/:id')
  movePin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.movePin(auth, id, body);
  }

  @Delete('pins/:id')
  removePin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.removePin(auth, id, body);
  }

  @Post('plans/:id/markups')
  addMarkup(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.addMarkup(auth, id, body);
  }

  @Delete('markups/:id')
  removeMarkup(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.removeMarkup(auth, id, body);
  }
}
