import { Body, Controller, Get, Headers, Put } from "@nestjs/common";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { RegisterFoldService } from "./register-fold.service";

/** The register field fold switch (contract 0.15.4833, U-27 step 4): one Settings screen. */
@Controller("settings/register-fold")
export class RegisterFoldController {
  constructor(private readonly svc: RegisterFoldService) {}

  @Get()
  get() {
    return this.svc.getState();
  }

  @Put()
  put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setState(auth, ifMatch, body);
  }
}
