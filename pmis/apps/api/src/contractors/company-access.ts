import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { uuidSchema } from '../common/zod';

/**
 * One owner for company access (jscpd wave 2): read is the Contractors
 * or Procurement screens, write is an editor of either, and a company
 * id that is not a uuid is simply not found.
 */
export async function canReadCompanies(access: AccessService, auth: AuthContext): Promise<void> {
  await access.requireAnyModuleView(auth, ['contractors', 'procurement']);
}

export async function canWriteCompanies(access: AccessService): Promise<void> {
  for (const m of ['contractors', 'procurement']) {
    const r = await access.regions(m, 'edit');
    if (r === null || r.length > 0) return;
  }
  throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot edit companies.' });
}

export function companyId(v: string): string {
  if (!uuidSchema.safeParse(v).success) throw problems.notFound();
  return v;
}
