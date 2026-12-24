import { Body, Controller, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { WhatIfService } from './what-if.service';

/** Saved What-If scenarios for the site Gantt (item 80, migration 9700). */
@Controller('sites')
export class WhatIfController {
  constructor(private readonly svc: WhatIfService) {}

  @Get(':id/what-if/scenarios')
  @Header('Cache-Control', 'no-store')
  list(@Param('id') id: string) {
    return this.svc.list(id);
  }

  @Post(':id/what-if/scenarios')
  @HttpCode(200)
  save(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(id, body);
  }

  @Get('what-if/scenarios/:id/compare')
  @Header('Cache-Control', 'no-store')
  compare(@Param('id') id: string) {
    return this.svc.compare(id);
  }

  @Get('what-if/scenarios/:a/compare-ab/:b')
  @Header('Cache-Control', 'no-store')
  compareAb(@Param('a') a: string, @Param('b') b: string) {
    return this.svc.compareAb(a, b);
  }

  @Post('what-if/scenarios/:id/simulations')
  @HttpCode(200)
  simulate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.simulate(id, body);
  }

  @Post('what-if/scenarios/:id/decide')
  @HttpCode(200)
  decide(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.decide(id, body);
  }

  @Post('what-if/scenarios/:id/apply')
  @HttpCode(200)
  apply(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.apply(id, body);
  }

  @Post('what-if/scenarios/:id/hide')
  @HttpCode(200)
  hide(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.hide(id, body);
  }

  @Get('what-if/completion')
  @Header('Cache-Control', 'no-store')
  completion() {
    return this.svc.completion();
  }

  @Put('what-if/completion')
  saveCompletion(@Body() body: unknown) {
    return this.svc.saveCompletion(body);
  }
}
