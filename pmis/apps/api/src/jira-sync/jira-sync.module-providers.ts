import { JiraSyncController } from './jira-sync.controller';
import { JiraSyncService } from './jira-sync.service';

/** Area provider list (app.module import ceiling): the Jira mirror doors and service (7230). */
export const JIRA_SYNC_CONTROLLERS = [JiraSyncController];
export const JIRA_SYNC_PROVIDERS = [JiraSyncService];
