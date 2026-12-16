import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { applyContext, type RequestContext } from '../common/context';
import { RegistersService } from '../registers/registers.service';
import { TaskDetailService } from '../workflow/task-detail.service';
import type { LiveEvent } from './live-events.service';

/**
 * The visibility probe of the live stream: may THIS person see the row an event is about? It runs in its own short transaction signed for that person
 * (the same context the request transaction uses), with the same read the record or task screen does, so a record in a region or module the person
 * cannot view is never announced to them.
 */
@Injectable()
export class LiveAccessService {
  constructor(private readonly db: DbService, private readonly registers: RegistersService, private readonly tasks: TaskDetailService) {}

  probeFor(ctx: RequestContext) {
    return (auth: AuthContext, ev: LiveEvent): Promise<boolean> => this.canSee(auth, ctx, ev);
  }

  async canSee(auth: AuthContext, ctx: RequestContext, ev: LiveEvent): Promise<boolean> {
    const what = ev.kind === 'presence' ? ev.entity : ev.kind;
    if (what !== 'record' && what !== 'task') return false;
    if (what === 'record' && !ev.key) return false;
    return this.db.client.$transaction(
      async (tx) => {
        await applyContext(tx, ctx);
        return this.db.runIn(tx, async () => (what === 'record' ? this.registers.canSee(auth, ev.key!, ev.id) : this.tasks.canSee(auth, ev.id)), ctx);
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  }
}
