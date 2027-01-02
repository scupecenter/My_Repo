import { Design48ReportQalController } from './report-qal.controller';
import { Design48ReportQalService } from './report-qal.service';
import { AiSearch14Controller } from './search14.controller';
import { AiSearch14Service } from './search14.service';
import { AiPlcAsk11Controller } from './plcask11.controller';
import { AiPlcAsk11Service } from './plcask11.service';

/** The ai-design48 surface wiring as two lists, spread into app.module.ts
 * beside AI_CONTROLLERS. Registered from this folder, not from ai/, so the
 * ai module does not import ai-design48 (module import cycle ratchet). */
export const DESIGN48_SURFACE_CONTROLLERS = [Design48ReportQalController, AiSearch14Controller, AiPlcAsk11Controller];
export const DESIGN48_SURFACE_PROVIDERS = [Design48ReportQalService, AiSearch14Service, AiPlcAsk11Service];
