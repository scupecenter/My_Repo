import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ExportAction } from '../security/export-lock';
import { TimeService } from './time.service';

/** Time tracking (contract tag `time`, 0.15.1452): the weekly timesheet of the signed-in person and the team view. Off until Settings > Screens > Time tracking is switched on. */
@Controller('time')
export class TimeController {
  constructor(private readonly svc: TimeService) {}

  @Get('week')
  week(@Query('start') start: string) { return this.svc.week(start); }

  @Put('entries')
  entry(@Body() body: unknown) { return this.svc.setEntry(body); }

  @Post('timer/start')
  @HttpCode(200)
  timerStart(@Body() body: unknown) { return this.svc.timerStart(body); }

  @Post('timer/stop')
  @HttpCode(200)
  timerStop() { return this.svc.timerStop(); }

  @Post('week/submit')
  @HttpCode(200)
  submit(@Body() body: unknown) { return this.svc.submit(body); }

  @Post('week/decide')
  @HttpCode(200)
  decide(@Body() body: unknown) { return this.svc.decide(body); }

  @Get('team')
  team() { return this.svc.team(); }

  /** 0.15.1520 (item 2): logged minutes per person in a period, RLS-scoped. */
  @Get('load')
  load(@Query() query: Record<string, unknown>) { return this.svc.load(query); }

  /** 0.15.1520 (item 3): the logged minutes of one task for the task drawer. */
  @Get('task/:id')
  task(@Param('id') id: string) { return this.svc.task(id); }

  /** 0.15.1520 (item 4): the dashboard hours card; `enabled: false` while the setting is off. */
  @Get('card')
  card() { return this.svc.card(); }

  /** 0.15.1520 (item 8): suggested rows for the week (touched tasks and planned work), never written. */
  @Get('week/suggestions')
  suggestions(@Query('start') start: string) { return this.svc.suggestions(start); }

  /** 0.15.1520 (item 5): the caller's own week as CSV through the shared export path (the download lock applies). */
  @ExportAction()
  @Get('week/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Query('start') start: string, @Res({ passthrough: true }) res: Response) {
    const { file, name } = await this.svc.exportWeek(start);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return file;
  }
}
