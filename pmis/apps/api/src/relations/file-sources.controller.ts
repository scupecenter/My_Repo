import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { FileSourcesService } from "./file-sources.service";

/** 0.15.923 (FR-4): the file sources (names edited in Settings) and the files of one record. */
@Controller()
export class FileSourcesController {
  constructor(private readonly svc: FileSourcesService) {}

  @Get("file-sources")
  list() {
    return this.svc.list();
  }

  @Get("files")
  ofRecord(@Auth() auth: AuthContext, @Query("kind") kind: string, @Query("id") id: string) {
    return this.svc.ofRecord(auth, kind ?? "", id ?? "");
  }

}
