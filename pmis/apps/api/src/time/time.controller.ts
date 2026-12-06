import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { TimeService } from './time.service';

/** Time tracking (contract tag `time`, 0.15.1452): the weekly timesheet of the signed-in person and the team view. Off until Settings > Screens > Time tracking is switched on. */
@Controller('time')
export class TimeController {
  constructor(private readonly svc: TimeService) {}

  @Get('week')
  week(@Query('start') start: string) { return this.svc.week(start); }

  @Put('entries')
  entry(@Body() body: unknown) { return this.svc.setEntry(body); }

  @Patch('entries/:id')
  updateEntry(@Param('id') id: string, @Body() body: unknown) { return this.svc.updateEntry(id, body); }

  @Post('entries/:id/void')
  @HttpCode(200)
  voidEntry(@Param('id') id: string) { return this.svc.voidEntry(id); }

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
}
