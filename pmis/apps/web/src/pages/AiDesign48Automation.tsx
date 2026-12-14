import { useState } from 'react';
import { useDesign48AutomationRun, useDesign48AutomationSurface } from '@/api/aiDesign48Automation';

/**
 * ai-design48 automation page: AI automation and operations manager.
 * Renders the live surface contract from the API (settings, permissions,
 * operations and the out-of-scope declaration at the point of use) and runs
 * one operation at a time; write operations stay approval/permission gated
 * on the server.
 */
export function AiDesign48Automation() {
  const surface = useDesign48AutomationSurface();
  const run = useDesign48AutomationRun();
  const [op, setOp] = useState('');
  const [bodyText, setBodyText] = useState('{}');
  const [localError, setLocalError] = useState('');

  if (surface.isPending) return <div data-testid="ai-design48-automation-loading">Loading…</div>;
  if (surface.isError) return <div data-testid="ai-design48-automation-error" role="alert">{surface.error.message}</div>;
  const s = surface.data;
  const selectedOp = op || s.operations[0] || '';

  const submit = () => {
    setLocalError('');
    try {
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      run.mutate({ op: selectedOp, body });
    } catch {
      setLocalError('Body must be a JSON object.');
    }
  };

  return (
    <main data-testid="ai-design48-automation-page">
      <h1>AI automation and operations manager</h1>
      <section aria-label="Items">
        <h2>Items</h2>
        <ul>{s.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
      <section aria-label="Settings">
        <h2>Settings</h2>
        <pre>{JSON.stringify(s.settings, null, 2)}</pre>
      </section>
      <section aria-label="Permissions">
        <h2>Permissions</h2>
        <ul>{s.permissions.map((p) => <li key={p}>{p}</li>)}</ul>
      </section>
      <section aria-label="Out of scope">
        <h2>Out of scope</h2>
        <ul>{s.outOfScope.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>
      <section aria-label="Run operation">
        <h2>Run operation</h2>
        <label>
          Operation
          <select data-testid="ai-design48-automation-op" value={selectedOp} onChange={(e) => setOp(e.target.value)}>
            {s.operations.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label>
          Body (JSON)
          <textarea data-testid="ai-design48-automation-body" value={bodyText} onChange={(e) => setBodyText(e.target.value)} rows={8} />
        </label>
        <button type="button" data-testid="ai-design48-automation-run" onClick={submit} disabled={run.isPending}>
          Run
        </button>
        {localError ? <div role="alert">{localError}</div> : null}
        {run.isError ? <div role="alert">{run.error.message}</div> : null}
        {run.data ? <pre data-testid="ai-design48-automation-result">{JSON.stringify(run.data.result, null, 2)}</pre> : null}
      </section>
    </main>
  );
}
