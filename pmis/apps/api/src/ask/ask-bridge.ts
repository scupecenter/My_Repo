/** The Connect Ask -> one AI engine bridge call site (8080 consumer side).
 *
 * After ask_ask queues a question, the surface asks the one AI engine to answer
 * it through its bridge (POST /ai/ask/connect-thread, AiAskService
 * .answerConnectThread), which writes the answer through ask_answer_write with
 * labelled citations. The engine carrier and this surface carrier merge
 * independently, so the call is guarded end to end: while the engine is not
 * merged (or its door is absent, or it refuses for any reason) the result is
 * written:false with a reason and the queued question stands exactly as
 * before — a bridge failure never fails or rolls back the question. */

export interface AskBridgeResult {
  written: boolean;
  reason?: string;
  id?: string;
}

export type AskBridgeFn = (body: { thread_id: string; question: string }) => Promise<AskBridgeResult>;

/** The bridge body cap (the engine's ask question cap); longer Connect questions stay queued unanswered. */
export const ASK_BRIDGE_MAX_QUESTION = 2000;

export async function callAskBridge(
  load: () => Promise<AskBridgeFn | null>,
  threadId: string,
  question: string,
): Promise<AskBridgeResult> {
  if (!threadId) return { written: false, reason: 'bridge_unavailable' };
  if (question.length > ASK_BRIDGE_MAX_QUESTION) return { written: false, reason: 'question_too_long_for_bridge' };
  try {
    const fn = await load();
    if (!fn) return { written: false, reason: 'ai_engine_not_merged' };
    const r = await fn({ thread_id: threadId, question });
    if (!r || typeof r.written !== 'boolean') return { written: false, reason: 'bridge_unavailable' };
    return r.written ? { written: true, ...(r.id ? { id: r.id } : {}) } : { written: false, reason: r.reason ?? 'bridge_unavailable' };
  } catch {
    return { written: false, reason: 'bridge_unavailable' };
  }
}
