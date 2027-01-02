/** The Connect Ask surface -> Ask module bridge (AI/Ask independence, 2026-12-12).
 *
 * Connect Ask is a surface consumer only: threads, panel and sharing live here, while asking
 * (switch, settings, caps, deterministic intents, AI consumption through its one AiInterface,
 * citation verification, audit) belongs to the independent Ask module. After ask_ask queues a
 * question, this surface calls AskService.answerConnectThread through a guarded dynamic
 * import, which writes the answer through ask_answer_write with labelled citations to real
 * record screens — or a plain no-records answer with empty citations, so a question never
 * waits forever. While the Ask carrier is absent the result is written:false with a reason
 * and the queued question stands; a bridge failure never fails the question. */

import type { AuthContext } from '../auth/auth.types';

export interface AskBridgeResult {
  written: boolean;
  reason?: string;
  id?: string;
}

export type AskBridgeFn = (auth: AuthContext, body: { thread_id: string; question: string; project_id?: string; portfolio_id?: string }) => Promise<AskBridgeResult>;

/** The one Ask question cap, end to end (Ask settings max_question_chars, at most 2000). */
const ASK_BRIDGE_MAX_QUESTION = 2000;

export async function callAskBridge(
  load: () => Promise<AskBridgeFn | null>,
  auth: AuthContext,
  threadId: string,
  question: string,
  projectId?: string,
  portfolioId?: string,
): Promise<AskBridgeResult> {
  if (!threadId) return { written: false, reason: 'bridge_unavailable' };
  if (question.length > ASK_BRIDGE_MAX_QUESTION) return { written: false, reason: 'question_too_long_for_bridge' };
  try {
    const fn = await load();
    if (!fn) return { written: false, reason: 'ai_engine_not_merged' };
    const r = await fn(auth, { thread_id: threadId, question, ...(projectId ? { project_id: projectId } : {}), ...(portfolioId ? { portfolio_id: portfolioId } : {}) });
    if (!r || typeof r.written !== 'boolean') return { written: false, reason: 'bridge_unavailable' };
    return r.written ? { written: true, ...(r.id ? { id: r.id } : {}) } : { written: false, reason: r.reason ?? 'bridge_unavailable' };
  } catch {
    // Guarded contract: a loader/bridge failure is bridge_unavailable; the
    // raw error message never travels to the caller (no internal detail leak).
    return { written: false, reason: 'bridge_unavailable' };
  }
}
