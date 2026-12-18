import { Body, CallHandler, Controller, Delete, ExecutionContext, Get, Injectable, NestInterceptor, Param, Patch, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { Observable, finalize } from 'rxjs';
import { problems } from '../common/problem';
import { PlansService } from './plans.service';


/** At most 2 plan uploads in flight process-wide (Strix 2026-12-18): each may buffer
 * 50 MB in memory, so concurrency is capped (100 MB worst case) and a further upload
 * is refused with 429 instead of multiplying memory use. */
@Injectable()
class PlanUploadGate implements NestInterceptor {
  private static inFlight = 0;
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (PlanUploadGate.inFlight >= 2) throw problems.rateLimited(30);
    PlanUploadGate.inFlight += 1;
    return next.handle().pipe(finalize(() => { PlanUploadGate.inFlight -= 1; }));
  }
}

const planUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 + 1024, files: 1, fields: 10, parts: 12 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

/** PM-1 (contract 0.15.9596): plan sheets with snag pins and simple markups (tag plans; default off, the ui.features plan_markup switch). */
@Controller()
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get('sites/:id/plans')
  list(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.plans.list(auth, id);
  }

  @Post('sites/:id/plans')
  @UseInterceptors(PlanUploadGate, planUpload())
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
    downloadHeaders(res, { name: f.name, contentType: f.mime, inline: true, cacheControl: 'private, no-store' });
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
