import { Design48AutomationController } from '../ai-design48/automation.controller';
import { Design48AutomationService } from '../ai-design48/automation.service';
import { DbDoorService } from '../platform/db-door';
import { ApprovalEngineController } from './approval-engine.controller';
import { ApprovalEngineService } from './approval-engine.service';

/**
 * Engine F (9920) and the ai-design48 automation surface (12042) as two
 * lists spread into app.module.ts, so the module import ceiling holds.
 * The platform database door rides with the approval engine: its service
 * and the separation-of-duties helper read through it, and the automation
 * store takes the same counted owner.
 */
export const APPROVAL_ENGINE_CONTROLLERS = [ApprovalEngineController];
export const APPROVAL_ENGINE_PROVIDERS = [ApprovalEngineService, DbDoorService];
export const DESIGN48_AUTOMATION_CONTROLLERS = [Design48AutomationController];
export const DESIGN48_AUTOMATION_PROVIDERS = [Design48AutomationService];
