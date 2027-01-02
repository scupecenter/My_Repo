import { Controller, Get, Param } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { CustomWidgetsService } from "./custom-widgets.service";

/** Custom metric widgets of the dashboard (contract tag `dashboard`, 0.15.594). */
@Controller()
export class CustomWidgetsController {
  constructor(private readonly svc: CustomWidgetsService) {}

  @Get("dashboard/custom-widgets/:code")
  value(@Auth() auth: AuthContext, @Param("code") code: string) {
    return this.svc.value(auth, code);
  }

}
