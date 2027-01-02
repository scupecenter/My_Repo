import { AiController } from './ai.controller';
import { AiFeaturesController } from './ai-features.controller';
import { AiFeaturesService } from './ai-features.service';
import { AiVisualController } from './ai-visual.controller';
import { AiVisualService } from './ai-visual.service';
import { AiReaderController } from './ai-reader.controller';
import { AiAskController } from './ai-ask.controller';
import { AiReaderService } from './ai-reader.service';
import { AiAskService } from './ai-ask.service';
import { AiAnswersController } from './ai-answers.controller';
import { AiAnswersService } from './ai-answers.service';
import { AiService } from './ai.service';
import { AiRegistry81Service } from './ai-registry81.service';
import { AiActionsController } from './ai-actions.controller';
import { AiActionsService } from './ai-actions.service';
import { AiActionsExecutorService } from './ai-actions-executor.service';

/** The AI area wiring as two lists, spread into app.module.ts (import ceiling). Semantic index (9735) and visual inspection (12234) ride the same lists. */
export const AI_CONTROLLERS = [AiController, AiFeaturesController, AiVisualController, AiReaderController, AiAskController, AiAnswersController, AiActionsController];
export const AI_PROVIDERS = [AiService, AiRegistry81Service, AiFeaturesService, AiVisualService, AiReaderService, AiAskService, AiAnswersService, AiActionsService, AiActionsExecutorService];
