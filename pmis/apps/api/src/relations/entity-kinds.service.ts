import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import { DbCallService } from "../db/db-call.service";
import { CatalogService, catalogConfig, type CatalogJson } from "./catalog.service";

/** PATCH /settings/entity-kinds/{kind}: only the name, the Arabic name, the active flag and the order. The table, expressions and module are code. */
type TypeJson = CatalogJson & { kind: string };

/**
 * FR-1 (contract 0.15.921): the entity kinds catalogue. Anyone signed in reads it (it holds names and where a kind opens, no records). The write goes through
 * admin_save_entity_kind (admin.settings edit for all regions, reason, If-Match, audited). Inactive kinds are hidden, never deleted.
 */
@Injectable()
export class EntityKindsService extends CatalogService<TypeJson> {
  constructor(db: DbCallService, access: AccessService) {
    super(db, access, catalogConfig<TypeJson>('entity_kinds_json', 'admin_save_entity_kind'));
  }
}
