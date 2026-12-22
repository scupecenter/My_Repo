import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { KanbanService } from './kanban.service';

/**
 * F5 (contract 0.15.32, migration 0118): the sites board and the tasks board (read only; there is no board endpoint that writes a site or a
 * task), and the WIP limits of the sites board in Settings.
 */
@Controller()
export class KanbanController {
  constructor(private readonly svc: KanbanService) {}

  @Get('boards/sites')
  sites(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.sitesBoard(auth, q);
  }

  @Get('boards/tasks')
  tasks(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.tasksBoard(auth, q);
  }

}
