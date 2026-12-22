import { describe, expect, it } from 'vitest';
import { ASK_DOOR_INTERFACES, loadAskDoor } from '../src/common/ask-door';

/** Item 33: one logical Ask door, three consumption interfaces
 * (direct / connect / ai), one guarded loader for both delegating
 * interfaces. No interface answers on its own while Ask is absent. */
describe('one Ask door, multiple interfaces (item 33)', () => {
  it('declares exactly the direct, connect and ai interfaces with distinct routes', () => {
    expect(ASK_DOOR_INTERFACES.map((i) => i.id)).toEqual(['direct', 'connect', 'ai']);
    const routes = ASK_DOOR_INTERFACES.flatMap((i) => [...i.routes]);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('resolves the door through the module registry when Ask is present', async () => {
    const door = {
      answerQuestion: async () => ({}),
      answerConnectThread: async () => ({ written: true, id: 'm1' }),
    };
    const ref = { get: () => door };
    const loaded = await loadAskDoor(ref, async () => ({ AskService: class {} }));
    expect(loaded).toBe(door);
    await expect(loaded!.answerConnectThread({} as never, { thread_id: 't', question: 'q' }))
      .resolves.toEqual({ written: true, id: 'm1' });
  });

  it('returns null, never throws, while the Ask carrier is absent', async () => {
    await expect(loadAskDoor(undefined, async () => null)).resolves.toBeNull();
    await expect(loadAskDoor({ get: () => undefined }, async () => null)).resolves.toBeNull();
    await expect(loadAskDoor({ get: () => undefined }, async () => ({}))).resolves.toBeNull();
    await expect(loadAskDoor(
      { get: () => { throw new Error('absent'); } },
      async () => ({ AskService: class {} }),
    )).resolves.toBeNull();
    await expect(loadAskDoor(
      { get: () => ({}) },
      async () => ({ AskService: class {} }),
    )).resolves.toBeNull();
  });
});
