import { Controller, Get, Query } from '@nestjs/common';
import { CustomLinksService } from './custom-links.service';

/** Label of a link custom field value, and lookup by number (any signed-in person; the database shows only what the caller may read). */
@Controller('custom-links')
export class CustomLinksController {
  constructor(private readonly svc: CustomLinksService) {}

  @Get('label')
  async label(@Query() query: unknown) {
    return { link: await this.svc.label(query) };
  }

  @Get('find')
  async find(@Query() query: unknown) {
    return { link: await this.svc.find(query) };
  }
}
