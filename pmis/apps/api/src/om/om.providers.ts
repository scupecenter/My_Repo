import { OmWorkspaceController } from './om-workspace.controller';
import { OmWorkspaceService } from './om-workspace.service';

/** O&M wiring as two lists, spread into app.module.ts (area provider list). */
export const OM_CONTROLLERS = [OmWorkspaceController];
export const OM_PROVIDERS = [OmWorkspaceService];
