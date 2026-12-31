/**
 * DOM-27 document engine job actions: every job state has its action on
 * the job list, or the route is gone. Pure mapping shared by the panel
 * and the tests; the API doors repeat every gate.
 */
export type JobAction =
  | 'preview' | 'submit' | 'approve' | 'reject' | 'rollback'
  | 'apply' | 'diffs' | 'download';

export const JOB_STAGES = [
  'generated', 'uploaded', 'security_checked', 'preview',
  'awaiting_approval', 'applying', 'applied', 'exported',
  'rolled_back', 'rejected', 'failed',
] as const;

export function jobActions(kind: string, stage: string): JobAction[] {
  if (kind === 'export' || kind === 'scheduled_export') {
    return stage === 'exported' || stage === 'generated' ? ['download'] : [];
  }
  if (kind === 'master_import') {
    if (stage === 'preview') return ['preview', 'diffs', 'apply'];
    if (stage === 'awaiting_approval') return ['preview', 'diffs', 'apply', 'reject'];
    if (stage === 'applied') return ['preview', 'diffs'];
    return ['preview'];
  }
  if (kind === 'import') {
    if (stage === 'preview') return ['preview', 'submit', 'reject'];
    if (stage === 'awaiting_approval') return ['preview', 'approve', 'reject'];
    if (stage === 'applied') return ['preview', 'rollback'];
    if (stage === 'uploaded' || stage === 'security_checked') return ['preview'];
    return ['preview'];
  }
  return [];
}

/** Every engine route and its fate: a UI caller, or removed. */
export const ROUTE_FATES: Array<{ route: string; fate: 'ui' | 'removed' }> = [
  { route: 'POST /document-engine/imports', fate: 'ui' },
  { route: 'GET /document-engine/imports/:id', fate: 'ui' },
  { route: 'POST /document-engine/imports/:id/submit', fate: 'ui' },
  { route: 'POST /document-engine/imports/:id/decisions', fate: 'ui' },
  { route: 'POST /document-engine/imports/:id/rollback', fate: 'ui' },
  { route: 'POST /document-engine/master-imports', fate: 'ui' },
  { route: 'GET /document-engine/master-imports/:id', fate: 'ui' },
  { route: 'GET /document-engine/master-imports/:id/diffs', fate: 'ui' },
  { route: 'POST /document-engine/master-imports/:id/apply', fate: 'ui' },
  { route: 'POST /document-engine/exports', fate: 'ui' },
  { route: 'GET /document-engine/exports', fate: 'ui' },
  { route: 'GET /document-engine/exports/:id/download', fate: 'ui' },
  { route: 'POST /document-engine/mapping-preview', fate: 'ui' },
  { route: 'POST /document-engine/cleanup-preview', fate: 'ui' },
];

export const SINGLE_MASTER_IMPORT = '/data-hub/master-import';
