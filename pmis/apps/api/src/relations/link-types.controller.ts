import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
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

  /** 9919: register coverage of the link store (declared links and the manual type). */
  @Get("record-links/coverage")
  coverage() {
    return this.svc.coverage();
  }

  /** 9919: a hand-made link between any two records; both ends must be editable by the caller. */
  @Post("record-links/manual")
  @HttpCode(201)
  createManual(@Body() body: unknown) {
    return this.svc.createManual(body);
  }

  /** 9919: delete a hand-made link (derived links are never deleted here). */
  @Delete("record-links/manual/:id")
  @HttpCode(200)
  deleteManual(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.deleteManual(id, body);
  }
}
