import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { CurrenciesService } from './currencies.service';

/** The currencies and the base currency (contract tag `settings`, 0.15.2775). */
@Controller()
export class CurrenciesController {
  constructor(private readonly svc: CurrenciesService) {}

  @Get('settings/currencies')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/currencies')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/currencies/rates')
  rates(@Query('limit') limit?: string) {
    return this.svc.rates(limit ? Number(limit) : undefined);
  }

  @Post('settings/currencies/rates')
  @HttpCode(201)
  addRate(@Body() body: unknown) {
    return this.svc.addRate(body);
  }
}
