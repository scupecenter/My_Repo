import { useState } from 'react';
import {
  useApplyLayoutTemplate,
  useLayoutChoice,
  useLayoutTemplates,
  usePrintPreview,
  useSaveLayoutTemplate,
} from '@/api/reportLayouts';
import { useToast } from '@/components/Toast';

/** A miniature preview of a template, before applying it. */
export function templateMiniPreview(kind: 'narrow_table' | 'cards' | 'chart'): string {
  if (kind === 'cards') return '▦ ▦\n▦ ▦  card per row, key fields first';
  if (kind === 'chart') return '▮▮▮  main chart + summary table';
  return '━━━  compact columns + totals row, A4';
}

/**
 * C1-15 (migration 10322): the layout template picker + print preview for
 * one report. A template applies in one click and is then customised; the
 * current layout can be saved as a template (personal or shared); print
 * preview shows the report as it will print (A4 + header/logo + footer +
 * page numbers) before saving, with overflow warnings.
 */
export function ReportLayoutTemplates({ reportKey, title, columns, rows }: {
  reportKey: string;
  title: string;
  columns: string[];
  rows: Record<string, unknown>[];
}) {
  const toast = useToast();
  const { data: templates } = useLayoutTemplates();
  const { data: choice } = useLayoutChoice(reportKey);
  const [reason, setReason] = useState('');
  const [saveName, setSaveName] = useState('');
  const apply = useApplyLayoutTemplate(reportKey);
  const save = useSaveLayoutTemplate();
  const preview = usePrintPreview();

  const currentKey = choice?.template_key ?? 'narrow_table';
  const onApply = (key: string) => {
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return; }
    apply.mutate({ template_key: key, reason: reason.trim() }, {
      onSuccess: () => toast('Layout template applied.'),
      onError: () => toast('Applying the layout template failed.'),
    });
  };
  const onSaveAsTemplate = () => {
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return; }
    if (saveName.trim().length < 1) { toast('Name the template first.'); return; }
    const key = saveName.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'custom_template';
    save.mutate({
      key,
      name_en: saveName.trim(), name_ar: saveName.trim(),
      kind: (templates?.find((t) => t.key === currentKey)?.kind ?? 'narrow_table'),
      definition: (templates?.find((t) => t.key === currentKey)?.definition ?? {
        density: 'compact', show_totals: true, print: { page_size: 'A4', orientation: 'portrait', simplified: false },
      }),
      scope: 'personal', reason: reason.trim(),
    }, {
      onSuccess: () => toast('Layout saved as a template.'),
      onError: () => toast('Saving the layout template failed.'),
    });
  };
  const onPreview = () => {
    preview.mutate({ template_key: currentKey, title, columns, rows });
  };

  return (
    <section aria-label="Layout templates">
      <h3>Layout</h3>
      <p data-testid="layout-current">Current template: {currentKey}</p>
      <ul>
        {(templates ?? []).map((t) => (
          <li key={t.key}>
            <strong>{t.name_en}</strong> ({t.kind})
            <pre data-testid={`layout-mini-${t.key}`}>{templateMiniPreview(t.kind)}</pre>
            <button type="button" data-testid={`layout-apply-${t.key}`} disabled={apply.isPending || currentKey === t.key} onClick={() => onApply(t.key)}>
              Apply
            </button>
          </li>
        ))}
      </ul>
      <label>
        Reason
        <input data-testid="layout-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div>
        <label>
          Save this layout as a template
          <input data-testid="layout-save-name" value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Template name" />
        </label>
        <button type="button" data-testid="layout-save" disabled={save.isPending} onClick={onSaveAsTemplate}>
          Save as template
        </button>
      </div>
      <div>
        <button type="button" data-testid="layout-preview" disabled={preview.isPending} onClick={onPreview}>
          Print preview
        </button>
        {preview.data ? (
          <div data-testid="layout-preview-result">
            <div dangerouslySetInnerHTML={{ __html: preview.data.html }} />
            {preview.data.warnings.map((w, i) => <p key={i} role="alert">{w}</p>)}
            <p>Estimated pages: {preview.data.pages_estimate}</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
