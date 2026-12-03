import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { UserStateService } from "./user-state.service";

/** The caller's own personal state (contract tag `me`, 0.15.4811). Signed in is the only requirement; every call touches the caller's own rows. */
@Controller("me/state")
export class UserStateController {
  constructor(private readonly svc: UserStateService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Post("reset")
  @HttpCode(200)
  reset(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.reset(auth, body);
  }

  @Get(":key")
  get(@Auth() auth: AuthContext, @Param("key") key: string) {
    return this.svc.get(auth, key);
  }

  @Put(":key")
  put(@Auth() auth: AuthContext, @Param("key") key: string, @Body() body: unknown) {
    return this.svc.put(auth, key, body);
  }

  @Delete(":key")
  remove(@Auth() auth: AuthContext, @Param("key") key: string) {
    return this.svc.remove(auth, key);
  }
}
