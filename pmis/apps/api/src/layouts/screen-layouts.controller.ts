import { Body, Controller, Delete, Get, Param, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ScreenLayoutsService } from "./screen-layouts.service";

/** The caller's own table layouts (contract tag `views`, 0.15.1171). */
@Controller("me")
export class ScreenLayoutsController {
  constructor(private readonly svc: ScreenLayoutsService) {}

  @Get("screen-layouts")
  all(@Auth() auth: AuthContext) {
    return this.svc.all(auth);
  }

  @Put("screen-layouts/:screen")
  save(@Auth() auth: AuthContext, @Param("screen") screen: string, @Body() body: unknown) {
    return this.svc.save(auth, screen, body);
  }

  @Delete("screen-layouts/:screen")
  reset(@Auth() auth: AuthContext, @Param("screen") screen: string) {
    return this.svc.reset(auth, screen);
  }
}
