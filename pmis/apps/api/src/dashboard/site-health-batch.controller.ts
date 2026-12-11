import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { BatchHealthService } from "./site-health-batch.service";

/** C5-11 (v2): the health badge in the site and company lists (R2-15b) — one aggregate call per page. */
@Controller()
export class BatchHealthController {
  constructor(private readonly svc: BatchHealthService) {}

  @Get("dashboard/site-health/batch")
  batch(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.batch(auth, q);
  }
}
