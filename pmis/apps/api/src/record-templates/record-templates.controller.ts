import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { RecordTemplatesService } from './record-templates.service';

/** Record templates (contract 0.15.621; sharing and the per-register default FT-19, contract 0.15.4250). The list is the caller's own plus the shared ones. */
@Controller('record-templates')
export class RecordTemplatesController {
  constructor(private readonly svc: RecordTemplatesService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
  }

  @Post()
  @HttpCode(201)
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Post(':id/share')
  @HttpCode(200)
  share(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.share(id, body);
  }

  @Post(':id/set-default')
  @HttpCode(200)
  setDefault(@Param('id') id: string) {
    return this.svc.setDefault(id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.svc.archive(id);
  }
}
