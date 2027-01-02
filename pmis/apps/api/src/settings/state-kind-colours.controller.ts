import { Body, Controller, Get, Put } from '@nestjs/common';
import { StateKindColoursService, stateKindColoursSchema } from './state-kind-colours.service';
import { parse } from '../common/zod';

/** GET/PUT /settings/state-kind-colours (L4-4, m-12, m-13, P4-4). */
@Controller('settings/state-kind-colours')
export class StateKindColoursController {
  constructor(private readonly svc: StateKindColoursService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Put()
  save(@Body() body: unknown) {
    return this.svc.save(parse(stateKindColoursSchema, body));
  }
}
