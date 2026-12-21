import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { useTranslation } from 'react-i18next';
import { EmptyState, LoadingSkeleton } from '@/components/States';

interface HubSurface {
  group: string; route: string; settingsKey: string;
  items: Array<{ item: string; module: string; grants: string[] }>;
  settings: Record<string, unknown>;
  operations: Array<{ op: string; item: string; write: boolean }>;
  outOfScope: string[];
}

/**
 * Engines hub in its place (Settings): APPROVED-12 unify
 * calendar/comments/data-quality (one service per concern) and PLATREV-26
 * integration-hub monitoring (connector health, sync lag, errors,
 * retry/dead-letter). Stored settings, records and typed operations are
 * served by settings/engines-hub; connectors stay off by default and
 * dead-letter replay is never automatic.
 */
export function EnginesHubPage() {
  const { t } = useTranslation();
  const [surface, setSurface] = useState<HubSurface | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  useEffect(() => {
    api.get<HubSurface>('settings/engines-hub/surface')
      .then(setSurface)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load the engines hub.'));
  }, []);

  async function runHealth() {
    try {
      const r = await api.post<{ result: unknown }>('settings/engines-hub/run', {
        body: { op: 'hub_health', body: { samples: [] } },
      });
      setResult(JSON.stringify(r.result, null, 2));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Run failed.');
    }
  }

  if (error) return <main><h1>Engines hub</h1><p role="alert">{error}</p></main>;
  if (!surface) return <main><h1>Engines hub</h1><LoadingSkeleton testid="engines-hub-loading" /></main>;
  return (
    <main>
      <h1>Engines hub: unified calendar/comments/data-quality and integration monitoring</h1>
      <p><a href="/settings">Settings</a></p>
      <section aria-label="Items">
        {surface.items.length === 0 ? <EmptyState title={t('states.no_results')} testid="engines-hub-empty" /> : null}
        {surface.items.map((i) => (
          <p key={i.item}>{i.item} · {i.module} · {i.grants.join(', ') || 'no grants'}</p>
        ))}
      </section>
      <section aria-label="Operations">
        {surface.operations.map((o) => (
          <p key={o.op}>{o.item} · {o.op}{o.write ? ' · write' : ''}</p>
        ))}
      </section>
      <section aria-label="Guardrails">
        {surface.outOfScope.map((x) => <p key={x}>{x}</p>)}
      </section>
      <button type="button" onClick={() => void runHealth()}>Check connector health</button>
      {result ? <pre>{result}</pre> : null}
    </main>
  );
}
