import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MyDayPinsService, MyDayPrefsService } from './my-day-pins.service';

/** C5-12 (migrations 10550 + 10551, contracts 0.15.10550 / 0.15.10551): the caller's My Day pins and box order. */
@Controller()
export class MyDayPinsController {
  constructor(private readonly svc: MyDayPinsService) {}

  @Get('me/day/pins')
  pins(@Auth() auth: AuthContext) {
    return this.svc.pins(auth);
  }

  /** Add, remove or reorder pins (op: add | remove | reorder); answers the full pin list. */
  @Post('me/day/pins')
  post(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.post(auth, body);
  }
}

@Controller()
export class MyDayPrefsController {
  constructor(private readonly svc: MyDayPrefsService) {}

  @Get('me/day/prefs')
  prefs(@Auth() auth: AuthContext) {
    return this.svc.prefs(auth);
  }

  /** Save the box order ([] = the default order); answers the saved order. */
  @Put('me/day/prefs')
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, body);
  }
}
