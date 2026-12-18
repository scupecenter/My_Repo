import { api, ApiError, downloadFile } from './client';
import type { Job } from './types';
import { trackRealJob } from './hybrid';

/**
 * The one bulk-zip job runner (jscpd wave 3): track the started job,
 * poll it, then download the file (audited). Resolves with the
 * downloaded name; a failed job throws its error, 600 polls time out.
 */
export async function pollZipJob(job: Job, onStart: ((id: string) => void) | undefined, wait: number): Promise<string> {
  trackRealJob(job.id);
  onStart?.(job.id);
  for (let i = 0; i < 600; i++) {
    const j = await api.get<Job>(`/jobs/${job.id}`);
    if (j.status === 'failed') throw new ApiError(500, j.error ?? ({ type: 'about:blank', title: 'Export failed', status: 500, code: 'unknown' } as never));
    if (j.status === 'done') return downloadFile(`/exports/zip/${job.id}/download`);
    await new Promise((r) => setTimeout(r, wait));
  }
  throw new Error('export timeout');
}
