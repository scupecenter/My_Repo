import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { LockLifecycleService } from "./lock-lifecycle.service";

/** Contract tag `locks`: lock lifecycle and modes — auto-lock, warning, schedules, gate expiry (migration 10441). */
@Controller("lock-lifecycle")
export class LockLifecycleController {
  constructor(private readonly lifecycle: LockLifecycleService) {}

  @Get("settings")
  settings() {
    return this.lifecycle.settings();
  }

  @Put("settings")
  saveSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.lifecycle.saveSettings(auth, ifMatch, body);
  }

  @Post("expire-gate")
  @HttpCode(200)
  expireGate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.lifecycle.expireGate(auth, body);
  }

  @Post("check/:kind/:id")
  @HttpCode(200)
  check(@Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.lifecycle.check(kind, id, body);
  }

  @Post("override/:kind/:id")
  @HttpCode(200)
  override(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.lifecycle.override(auth, kind, id, body);
  }

  @Post("schedule/:kind/:id")
  @HttpCode(200)
  schedule(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.lifecycle.schedule(auth, kind, id, body);
  }

  @Post("apply-auto/:kind/:id")
  @HttpCode(200)
  applyAuto(@Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.lifecycle.applyAuto(kind, id, body);
  }
}
