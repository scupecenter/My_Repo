import { Body, Get, Headers, Param, Post, Put } from '@nestjs/common';

/**
 * One owner for the settings rules controllers (jscpd wave 2): list,
 * per-rule log, create and If-Match update are the same doors; each
 * controller keeps its route and its own extra doors. The session guard
 * is global; the database checks the rights.
 */
export interface RulesPort {
  get(): unknown;
  log(id: string): unknown;
  create(body: unknown): unknown;
  update(id: string, ifMatch: string | undefined, body: unknown): unknown;
}

export abstract class RulesController<S extends RulesPort> {
  protected constructor(protected readonly svc: S) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Get(':id/log')
  log(@Param('id') id: string) {
    return this.svc.log(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Put(':id')
  update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.update(id, ifMatch, body);
  }
}
