import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { LinkTypesService } from "./link-types.service";

/** 0.15.922 (FR-2): the link types (names edited in Settings) and the links of one record. */
@Controller()
export class LinkTypesController {
  constructor(private readonly svc: LinkTypesService) {}

  @Get("link-types")
  list() {
    return this.svc.list();
  }

  @Get("record-links")
  ofRecord(@Auth() auth: AuthContext, @Query("kind") kind: string, @Query("id") id: string) {
    return this.svc.ofRecord(auth, kind ?? "", id ?? "");
  }

}
