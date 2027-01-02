import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import {
  useArchiveTemplate, useInstantiateTemplate, usePublishTemplate, useReapplyTemplate, useReportTemplate,
  useReportTemplates, useReportTemplateUses, useReportTemplateVersions, useSaveTemplate, useSetTemplateDefault,
} from '@/api/reportTemplates';
import { validateTemplateDefinition, type TemplateDefinition, type TemplateDto } from '@/reports/report-template';
import { Select } from '@/components/ui/Select';

/**
 * C1-2 (migration 10261): report definition templates — use a template (preview, then create a report
 * from it in one click and edit it before saving), save the open report as a template, and manage
 * templates (publish, archive, default per team/project, re-apply onto a report). Editing a template
 * never changes the reports made from it; only an explicit re-apply does.
 */
export function ReportTemplates({ definition, reportId, onInstantiated }: {
  definition: TemplateDefinition | null;
  reportId?: string | null;
  onInstantiated?: (report: { id: string; name: string }) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const templates = useReportTemplates();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = useReportTemplate(previewId);
  const versions = useReportTemplateVersions(previewId);
  const uses = useReportTemplateUses(previewId);
  const [name, setName] = useState('');
  const [scopeType, setScopeType] = useState<'organisation' | 'team' | 'project'>('team');
  const [scopeKey, setScopeKey] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = useSaveTemplate();
  const publish = usePublishTemplate();
  const archive = useArchiveTemplate();
  const instantiate = useInstantiateTemplate();
  const reapply = useReapplyTemplate();
  const setDefault = useSetTemplateDefault();
  const why = () => reason.trim() || t('reports.templates.reason_default');
  const fail = (e: unknown) => { setErr(errText(e, t)); };
  const ok = (msg: string) => { setErr(null); toast(msg); };
  const items = templates.data ?? [];

  const applyTemplate = (tpl: TemplateDto) => {
    instantiate.mutate({ id: tpl.id, name: tpl.name, definition: tpl.definition, reason: why() }, {
      onSuccess: (r) => { ok(t('reports.templates.instantiated')); onInstantiated?.(r.report); },
      onError: fail,
    });
  };

  return (
    <div className="space-y-3" data-testid="reports-templates">
      <h2 className="text-sm font-bold">{t('reports.templates.title')}</h2>
      {err && <p className="text-sm text-bad" role="alert" data-testid="reports-templates-error">{err}</p>}
      {items.length ? (
        <ul className="space-y-1 text-sm" data-testid="reports-templates-list">
          {items.map((tpl) => (
            <li key={tpl.id} className="flex flex-wrap items-center gap-1 rounded border border-line px-2 py-1">
              <button type="button" className="min-w-0 flex-1 truncate text-start font-semibold hover:underline" onClick={() => setPreviewId(previewId === tpl.id ? null : tpl.id)} data-testid={`reports-templates-preview-${tpl.id}`}>
                {tpl.name} <span className="font-normal text-mute">v{tpl.version} · {tpl.scope_type} · {tpl.status}{tpl.is_default ? ` · ${t('reports.templates.default_badge')}` : ''}</span>
              </button>
              {tpl.status === 'published' && (
                <button type="button" className="btn px-2" disabled={instantiate.isPending} onClick={() => applyTemplate(tpl)} data-testid={`reports-templates-use-${tpl.id}`}>
                  {t('reports.templates.use')}
                </button>
              )}
              {tpl.status === 'draft' && (
                <button type="button" className="btn px-2" disabled={publish.isPending} onClick={() => publish.mutate({ id: tpl.id, reason: why() }, { onSuccess: () => ok(t('reports.templates.saved')), onError: fail })} data-testid={`reports-templates-publish-${tpl.id}`}>
                  {t('reports.templates.publish')}
                </button>
              )}
              {tpl.status !== 'archived' && (
                <button type="button" className="btn px-2" disabled={archive.isPending} onClick={() => archive.mutate({ id: tpl.id, reason: why() }, { onSuccess: () => ok(t('reports.templates.saved')), onError: fail })} data-testid={`reports-templates-archive-${tpl.id}`}>
                  {t('reports.templates.archive')}
                </button>
              )}
              {tpl.status === 'published' && tpl.scope_type !== 'organisation' && (
                <button type="button" className="btn px-2" disabled={setDefault.isPending} onClick={() => setDefault.mutate({ scope_type: tpl.scope_type as 'team' | 'project', scope_key: tpl.scope_key, template_id: tpl.id, reason: why() }, { onSuccess: () => ok(t('reports.templates.saved')), onError: fail })} data-testid={`reports-templates-default-${tpl.id}`}>
                  {t('reports.templates.set_default')}
                </button>
              )}
              {reportId && tpl.status === 'published' && (
                <button type="button" className="btn px-2" disabled={reapply.isPending} onClick={() => reapply.mutate({ id: tpl.id, version: tpl.version, report_id: reportId, reason: why() }, { onSuccess: () => ok(t('reports.templates.saved')), onError: fail })} data-testid={`reports-templates-reapply-${tpl.id}`}>
                  {t('reports.templates.reapply')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-mute">{t('reports.templates.no_templates')}</p>}
      {preview.data && (
        <div className="rounded border border-line p-2 text-sm" data-testid="reports-templates-preview">
          <p><strong>{preview.data.name}</strong> — {preview.data.definition.screen_key}</p>
          <p className="text-mute">{t('reports.templates.preview_format')}: {preview.data.definition.default_format ?? '—'} · {t('reports.templates.preview_cadence')}: {preview.data.definition.schedule?.cadence ?? '—'} · {t('reports.templates.preview_columns')}: {((preview.data.definition.columns as { order?: unknown[] } | undefined)?.order?.length ?? 0)}</p>
          <p className="text-mute">{t('reports.templates.preview_note')}</p>
          {(versions.data?.length ?? 0) > 0 && (
            <p className="text-mute">{t('reports.templates.versions')}: {versions.data?.map((v) => `v${v.version}`).join(', ')}</p>
          )}
          {(uses.data?.length ?? 0) > 0 && (
            <p className="text-mute">{t('reports.templates.uses')}: {uses.data?.map((u) => `${u.report_name} (v${u.template_version})`).join(', ')}</p>
          )}
        </div>
      )}
      <details className="border-t border-line pt-3 text-sm">
        <summary className="cursor-pointer font-semibold">{t('reports.templates.save_current')}</summary>
        <div className="mt-2 space-y-2">
          <label className="block">{t('reports.templates.template_name')}
            <input className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="reports-templates-name" />
          </label>
          <div className="flex gap-2">
            <label className="block flex-1">{t('reports.templates.scope_type')}
              <Select className="input mt-1 w-full" value={scopeType} onChange={(e) => setScopeType(e.target.value as typeof scopeType)} data-testid="reports-templates-scope-type">
                <option value="organisation">{t('reports.templates.scope_organisation')}</option>
                <option value="team">{t('reports.templates.scope_team')}</option>
                <option value="project">{t('reports.templates.scope_project')}</option>
              </Select>
            </label>
            <label className="block flex-1">{t('reports.templates.scope_key')}
              <input className="input mt-1 w-full" value={scopeKey} onChange={(e) => setScopeKey(e.target.value)} maxLength={120} data-testid="reports-templates-scope-key" />
            </label>
          </div>
          <label className="block">{t('reports.templates.reason')}
            <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reports.templates.reason_default')} data-testid="reports-templates-reason" />
          </label>
          <button type="button" className="btn" disabled={!definition || !name.trim() || !scopeKey.trim() || save.isPending}
            onClick={() => {
              const errs = validateTemplateDefinition(definition as TemplateDefinition);
              if (errs.length) { setErr(errs.join(' ')); return; }
              save.mutate({ name: name.trim(), scope_type: scopeType, scope_key: scopeKey.trim(), definition: definition as TemplateDefinition, reason: why() }, { onSuccess: () => { setName(''); ok(t('reports.templates.saved')); }, onError: fail });
            }} data-testid="reports-templates-save">
            {t('reports.templates.save')}
          </button>
        </div>
      </details>
    </div>
  );
}
