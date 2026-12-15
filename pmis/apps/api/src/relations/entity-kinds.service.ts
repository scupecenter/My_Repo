import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { CatalogService, catalogConfig, catalogPatch, type CatalogJson } from "./catalog.service";

/** PATCH /settings/entity-kinds/{kind}: only the name, the Arabic name, the active flag and the order. The table, expressions and module are code. */
const entityKindPatch = catalogPatch;
type TypeJson = CatalogJson & { kind: string };

/**
 * FR-1 (contract 0.15.921): the entity kinds catalogue. Anyone signed in reads it (it holds names and where a kind opens, no records). The write goes through
 * admin_save_entity_kind (admin.settings edit for all regions, reason, If-Match, audited). Inactive kinds are hidden, never deleted.
 */
@Injectable()
export class EntityKindsService extends CatalogService<TypeJson> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, catalogConfig<TypeJson>('entity_kinds_json', 'admin_save_entity_kind'));
  }
}
