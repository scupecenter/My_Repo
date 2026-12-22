import { PmoIntegrationController } from '../pmo-integration/pmo-integration.controller';
import { PmoIntegrationService } from '../pmo-integration/pmo-integration.service';
import { PmoFoundationController } from '../pmo-foundation/pmo-foundation.controller';
import { PmoFoundationService } from '../pmo-foundation/pmo-foundation.service';
import { PmoSettingsController } from '../settings/pmo-settings.controller';
import { PmoPathController } from '../pmo-path/pmo-path.controller';
import { PmoPathSettingsController } from '../settings/pmo-path-settings.controller';
import { PmoPathService } from '../pmo-path/pmo-path.service';
import { PlcFoundation28Controller } from '../pmo-path/plc-foundation28/foundation28.controller';
import { PlcFoundation28Service } from '../pmo-path/plc-foundation28/foundation28.service';
import { PlcSurfaces15Controller } from '../pmo-path/plc-surfaces15/surfaces15.controller';
import { PlcSurfaces15Service } from '../pmo-path/plc-surfaces15/surfaces15.service';
import { PlcCreation22Controller } from '../pmo-path/plc-creation22/creation22.controller';
import { PlcCreation22Service } from '../pmo-path/plc-creation22/creation22.service';
import { Plc32Controller } from '../ai-design48/plc32.controller';
import { Plc32Service } from '../ai-design48/plc32.service';
import { PmoGovernanceController } from '../pmo-governance/pmo-governance.controller';
import { PmoGovernanceSettingsController } from '../settings/pmo-governance-settings.controller';
import { PmoGovernanceService } from '../pmo-governance/pmo-governance.service';
import { RolloutPlanController } from '../rollout-plan/rollout-plan.controller';
import { RolloutPlanSettingsController } from '../settings/rollout-plan-settings.controller';
import { RolloutPlanService } from '../rollout-plan/rollout-plan.service';
import { PmoBaselineController } from '../pmo-baseline/pmo-baseline.controller';
import { PmoBaselineService } from '../pmo-baseline/pmo-baseline.service';
import { PmoFeaturesController } from '../pmo-features/pmo-features.controller';
import { PmoFeaturesSettingsController } from '../settings/pmo-features-settings.controller';
import { PmoFeaturesService } from '../pmo-features/pmo-features.service';
import { Pmo14Controller as Pmo14FeaturesController } from '../pmo-features/pmo14.controller';
import { Pmo14Service as Pmo14FeaturesService } from '../pmo-features/pmo14.service';
import { SalesReadinessController } from '../sales-readiness/sales-readiness.controller';
import { SalesReadinessService } from '../sales-readiness/sales-readiness.service';
import { DbDoorService } from '../platform/db-door';
import { PmoRiskAppetiteController, PmoRiskController, PmoRiskResponseController } from '../pmo-risk/pmo-risk.controller';
import { PmoRiskService } from '../pmo-risk/pmo-risk.service';
import { PmoPredictiveController } from '../pmo-predictive/pmo-predictive.controller';
import { PmoPredictiveSettingsController } from '../settings/pmo-predictive-settings.controller';
import { PmoPredictiveService } from '../pmo-predictive/pmo-predictive.service';
import { PmoExportsController } from '../pmo-exports/pmo-exports.controller';
import { PmoExportsSettingsController } from '../settings/pmo-exports-settings.controller';
import { PmoExportsService } from '../pmo-exports/pmo-exports.service';
import { PmoExportKinds } from '../pmo-exports/pmo-export.kind'; // 0.15.10900

/** The PMO area wiring as lists, spread into app.module.ts at the positions
 * the individual controllers/providers held, so app.module stays under its
 * import ceiling. Foundation (integration + foundation + settings), the
 * PMO bundles (path/PLC surfaces, governance, rollout, baseline, sales readiness, features),
 * PMO risk/predictive and PMO exports each keep their original registration order. */
export const PMO_FOUNDATION_CONTROLLERS = [PmoIntegrationController, PmoSettingsController, PmoFoundationController];
export const PMO_FOUNDATION_PROVIDERS = [PmoIntegrationService, PmoFoundationService];
export const PMO_BUNDLE_CONTROLLERS = [
  PmoPathController, PmoPathSettingsController, PlcSurfaces15Controller, PlcCreation22Controller, PlcFoundation28Controller, Plc32Controller,
  PmoGovernanceSettingsController, PmoGovernanceController, RolloutPlanSettingsController, RolloutPlanController, PmoBaselineController, SalesReadinessController,
  PmoFeaturesController, PmoFeaturesSettingsController, Pmo14FeaturesController,
];
export const PMO_BUNDLE_PROVIDERS = [
  PmoPathService, PlcSurfaces15Service, PlcCreation22Service, PlcFoundation28Service, Plc32Service,
  PmoGovernanceService, RolloutPlanService, PmoBaselineService, DbDoorService, SalesReadinessService,
  PmoFeaturesService, Pmo14FeaturesService,
];
export const PMO_EXPORTS_CONTROLLERS = [PmoExportsSettingsController, PmoExportsController];
export const PMO_EXPORTS_PROVIDERS = [PmoExportsService, PmoExportKinds];
export const PMO_RISK_CONTROLLERS = [
  PmoRiskController, PmoRiskResponseController, PmoRiskAppetiteController, PmoPredictiveSettingsController, PmoPredictiveController,
];
export const PMO_RISK_PROVIDERS = [PmoRiskService, PmoPredictiveService];
