import { EntityKindsController } from "./entity-kinds.controller";
import { EntityKindsService } from "./entity-kinds.service";
import { EntityPageController } from "./entity-page.controller";
import { EntityPageService } from "./entity-page.service";
import { EntityRelatedController } from "./entity-related.controller";
import { EntityRelatedService } from "./entity-related.service";
import { FileSourcesController } from "./file-sources.controller";
import { FileSourcesService } from "./file-sources.service";
import { LinkTypesController } from "./link-types.controller";
import { LinkTypesService } from "./link-types.service";

/** Relations area wiring: one import in app.module instead of ten (import ceiling). */
export const RELATIONS_CONTROLLERS = [
  EntityRelatedController,
  EntityKindsController,
  EntityPageController,
  LinkTypesController,
  FileSourcesController,
];
export const RELATIONS_PROVIDERS = [
  EntityRelatedService,
  EntityKindsService,
  EntityPageService,
  LinkTypesService,
  FileSourcesService,
];
