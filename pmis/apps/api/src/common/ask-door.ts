/**
 * The one logical Ask door (wave 5b, item 33) and its consumption
 * interfaces. Asking itself — switch, settings, caps, deterministic
 * intents, AI consumption through the one AiInterface, citation
 * verification, audit — belongs to the independent Ask module
 * (AskService). The three surfaces below are interfaces over that one
 * door, never three ask engines:
 *
 * - direct:  POST /ask (+ ask/features, extensions, settings) — AskController.
 * - connect: POST /connect/ask/questions (+ threads/share) — the Connect
 *   surface queues the question, then answers through this door.
 * - ai:      POST /ai/ask (+ sessions/convert) — the AI record-reader
 *   interface; its connect-thread door delegates back through this door.
 *
 * Consumers resolve the door through loadAskDoor, the single guarded
 * loader both the Connect surface and the AI interface use (kept in
 * common/ with no outgoing imports, so neither interface grows a new
 * static module edge into ask/; each interface passes its own dynamic
 * AskService loader): while the
 * Ask carrier is absent it returns null and the caller answers with its
 * plain unavailable reason, so no interface ever invents its own
 * answering path or reaches a model directly.
 */
export const ASK_DOOR_INTERFACES = [
  { id: 'direct', owner: 'src/ask/ask.controller.ts', routes: ['POST /ask', 'GET /ask/features', 'POST /ask/extensions'] },
  { id: 'connect', owner: 'src/connect-ask/connect-ask.controller.ts', routes: ['POST /connect/ask/questions', 'GET /connect/ask/threads'] },
  { id: 'ai', owner: 'src/ai/ai-ask.controller.ts', routes: ['POST /ai/ask', 'POST /ai/ask/sessions', 'POST /ai/ask/connect-thread'] },
] as const;

export interface AskDoor {
  answerQuestion?: unknown;
  answerConnectThread(auth: unknown, body: { thread_id: string; question: string; project_id?: string }): Promise<{ written: boolean; reason?: string; id?: string }>;
}

/** The slice of Nest's ModuleRef the door loader needs (injectable in tests). */
export interface AskDoorModuleRef {
  get(token: never, options: { strict: false }): unknown;
}

type AskServiceModule = { AskService?: unknown };

/**
 * Resolve the one Ask door from the module registry, guarded: a missing
 * carrier, a missing provider or any load failure returns null instead
 * of throwing, exactly as both former per-surface loaders behaved.
 */
export async function loadAskDoor(
  moduleRef: AskDoorModuleRef | undefined,
  loadModule: () => Promise<AskServiceModule | null>,
): Promise<AskDoor | null> {
  if (!moduleRef) return null;
  try {
    const mod = await loadModule();
    if (!mod?.AskService) return null;
    const found = moduleRef.get(mod.AskService as never, { strict: false }) as Partial<AskDoor> | undefined;
    if (!found || (typeof found.answerConnectThread !== 'function' && !found.answerQuestion)) return null;
    return found as AskDoor;
  } catch {
    return null;
  }
}
