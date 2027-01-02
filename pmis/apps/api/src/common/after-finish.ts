import type { Response } from 'express';

/**
 * Run `go` after the response is sent: the request transaction has
 * committed by then, so the worker can see the job.
 */
export function afterFinish(res: Response): (go: () => void) => void {
  return (go) => {
    res.once('finish', go);
  };
}
