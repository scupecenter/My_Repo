import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { LockExceptionsService } from "./lock-exceptions.service";

/** Contract tag `locks`: exceptions to a record lock, and the documented copy behaviour (migration 10460). */
@Controller("lock-exceptions")
export class LockExceptionsController {
  constructor(private readonly exceptions: LockExceptionsService) {}

  @Get("settings")
  settings() {
    return this.exceptions.settings();
  }

  @Put("settings")
  saveSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.exceptions.saveSettings(auth, ifMatch, body);
  }

  @Get("copy/:kind/:id")
  copyState(@Param("kind") kind: string, @Param("id") id: string) {
    return this.exceptions.copyState(kind, id);
  }

  @Get("fields/:kind/:id")
  fieldsFor(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.exceptions.fieldsFor(auth, kind, id);
  }

  @Get(":kind/:id")
  list(@Param("kind") kind: string, @Param("id") id: string) {
    return this.exceptions.list(kind, id);
  }

  @Post(":kind/:id")
  @HttpCode(200)
  add(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.exceptions.add(auth, kind, id, body);
  }

  @Delete(":kind/:id")
  @HttpCode(200)
  remove(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.exceptions.remove(auth, kind, id, body);
  }
}
