import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { oneParam, type Query as Q } from "../common/query";
import { StructuralLocksService } from "./structural-locks.service";

/** Contract tag `locks`: structural locks — list/view structure and program/portfolio freeze (migration 10462). */
@Controller("structural-locks")
export class StructuralLocksController {
  constructor(private readonly locks: StructuralLocksService) {}

  @Get("settings")
  settings() {
    return this.locks.settings();
  }

  @Put("settings")
  saveSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.locks.saveSettings(auth, ifMatch, body);
  }

  @Get("views")
  viewList(@Query() q: Q) {
    return this.locks.viewList(oneParam(q, "kind"));
  }

  @Post("views/:kind/:key")
  @HttpCode(200)
  lockView(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("key") key: string, @Body() body: unknown) {
    return this.locks.setViewLock(auth, kind, key, body, true);
  }

  @Delete("views/:kind/:key")
  @HttpCode(200)
  unlockView(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("key") key: string, @Body() body: unknown) {
    return this.locks.setViewLock(auth, kind, key, body, false);
  }

  @Get("programs/:kind/:id")
  programState(@Param("kind") kind: string, @Param("id") id: string) {
    return this.locks.programState(kind, id);
  }

  @Post("programs/:kind/:id")
  @HttpCode(200)
  lockProgram(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.locks.setProgramLock(auth, kind, id, body, true);
  }

  @Delete("programs/:kind/:id")
  @HttpCode(200)
  unlockProgram(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.locks.setProgramLock(auth, kind, id, body, false);
  }
}
