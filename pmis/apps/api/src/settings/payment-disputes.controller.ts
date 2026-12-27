import { Body, Controller, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { PaymentDisputesService } from "./payment-disputes.service";

/** Package 41 dispute doors under the existing settings/payment surface. */
@Controller("settings/payment/disputes")
export class PaymentDisputesController {
  constructor(private readonly svc: PaymentDisputesService) {}

  @Post("record")
  record(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.record(auth, body); }

  @Post("act")
  act(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.act(auth, body); }
}
