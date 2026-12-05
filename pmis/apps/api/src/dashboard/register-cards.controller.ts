import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { RegisterCardsService } from "./register-cards.service";

/** The per-register dashboard cards (FINAL-S1, contract tag `dashboard`, 0.15.1981, migration 1981). Read only. */
@Controller("dashboard/register-cards")
export class RegisterCardsController {
  constructor(private readonly svc: RegisterCardsService) {}

  @Get()
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.get(auth, q);
  }
}
