import { AiController } from './ai.controller';
import { AiSettingsController } from '../settings/ai-settings.controller';
import { AiFeaturesController } from './ai-features.controller';
import { AiFeaturesService } from './ai-features.service';
import { AiVisualController } from './ai-visual.controller';
import { AiVisualService } from './ai-visual.service';
import { AiReaderController } from './ai-reader.controller';
import { AiReaderSettingsController } from '../settings/ai-reader-settings.controller';
import { AiAskController } from './ai-ask.controller';
import { AiReaderService } from './ai-reader.service';
import { AiAskService } from './ai-ask.service';
import { AiAnswersController } from './ai-answers.controller';
import { AiAnswersService } from './ai-answers.service';
import { AiService } from './ai.service';
import { Design48ReportQalController } from '../ai-design48/report-qal.controller';
import { Design48ReportQalService } from '../ai-design48/report-qal.service';
import { AiQal22Controller } from '../ai-qal22/qal22.controller';
import { AiQal22Service } from '../ai-qal22/qal22.service';
import { AiGovernance52Controller } from '../ai-governance52/governance52.controller';
import { AiGovernance52Service } from '../ai-governance52/governance52.service';
import { AiSearch14Controller } from '../ai-design48/search14.controller';
import { AiSearch14Service } from '../ai-design48/search14.service';
import { AiPlcAsk11Controller } from '../ai-design48/plcask11.controller';
import { AiPlcAsk11Service } from '../ai-design48/plcask11.service';

/** The AI area wiring as two lists, spread into app.module.ts (import ceiling). Semantic index (9735) and visual inspection (12234) ride the same lists. */
export const AI_CONTROLLERS = [AiSettingsController, AiController, AiFeaturesController, AiVisualController, AiReaderSettingsController, AiReaderController, AiAskController, AiAnswersController, Design48ReportQalController, AiQal22Controller, AiGovernance52Controller, AiSearch14Controller, AiPlcAsk11Controller];
export const AI_PROVIDERS = [AiService, AiFeaturesService, AiVisualService, AiReaderService, AiAskService, AiAnswersService, Design48ReportQalService, AiQal22Service, AiGovernance52Service, AiSearch14Service, AiPlcAsk11Service];
