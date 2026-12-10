import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRegisterDefs } from '@/api/registers';
import { useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { registeredScreens, registerFormatCols, staticFormatCols, useRecordedTables, type CatCol } from '@/lib/tableCatalogue';
import { FormatRulesEditor } from './FormatRulesEditor';
import type { FormatRule } from '@/lib/condFormat';
import { errText, FormDialog } from './FormDialog';
import { canEditDisplayDefaults } from './TableStandard';
import { useToast } from './Toast';

/**
 * TA-8 layer 2: the shared default rules of a table (the section table_format of the setting ui.features). The save goes through the same PUT as the other
 * interface settings: a reason, If-Match and an audit entry. A person's own rules win over the default; this only sets what a table starts with.
 */
function useTableDefaults() {
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const tables = (q.data?.sections.table_format?.tables ?? {}) as Record<string, FormatRule[]>;
  const write = (key: string, rules: FormatRule[] | null, reason: string, done: () => void) => {
    if (!q.data) return;
    const next: Record<string, FormatRule[]> = { ...tables };
    if (rules && rules.length) next[key] = rules; else delete next[key];
    save.mutate({ sections: { table_format: { tables: next } }, reason, version: q.data.version }, { onSuccess: done });
  };
  return { tables, write, save, ready: !!q.data };
}

/** In the Layout panel of a table: an administrator sets or removes the default rules of this table. */
export function TableDefaultControls({ screen, rules }: { screen: string; rules: FormatRule[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const d = useTableDefaults();
  const [mode, setMode] = useState<'set' | 'remove' | null>(null);
  if (!canEditDisplayDefaults(me) || !d.ready) return null;
  const has = !!d.tables[screen]?.length;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="fmt-default-controls">
      <button type="button" className="btn px-2 py-1 text-xs" disabled={rules.length === 0} data-testid="fmt-default-set" onClick={() => setMode('set')}>{t('fmt.default_set')}</button>
      {has && <button type="button" className="btn px-2 py-1 text-xs" data-testid="fmt-default-remove" onClick={() => setMode('remove')}>{t('fmt.default_remove')}</button>}
      {mode && (
        <FormDialog open onClose={() => setMode(null)} testid="fmt-default-dialog" title={t(mode === 'set' ? 'fmt.default_set_title' : 'fmt.default_remove_title')} busy={d.save.isPending}
          error={d.save.isError ? errText(d.save.error, t) : null}
          onSubmit={(reason) => d.write(screen, mode === 'set' ? rules : null, reason, () => { toast(t('settings.audited')); setMode(null); })}>
          <p className="text-sm text-mute">{t(mode === 'set' ? 'fmt.default_set_note' : 'fmt.default_remove_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}

/** Administration > Settings > Screens > Tables: the tables that have a default, each removable with a reason. */
export function TableFormatCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const d = useTableDefaults();
  const [del, setDel] = useState<string | null>(null);
  const keys = Object.keys(d.tables).sort();
  const can = canEditDisplayDefaults(me);
  return (
    <section className="card space-y-3 p-4" data-testid="fmt-defaults-card">
      <div>
        <h2 className="font-bold">{t('fmt.defaults_title')}</h2>
        <p className="text-sm text-mute">{t('fmt.defaults_note')}</p>
      </div>
      {keys.length === 0 && <p className="text-sm text-mute" data-testid="fmt-defaults-none">{t('fmt.defaults_none')}</p>}
      <ul className="space-y-1">
        {keys.map((k) => (
          <li key={k} className="flex items-center gap-2 text-sm" data-testid={`fmt-default-${k}`}>
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{k}</span>
            <span className="text-mute">{t('fmt.defaults_count', { count: d.tables[k]!.length })}</span>
            {can && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`fmt-default-del-${k}`} onClick={() => setDel(k)}>{t('fmt.default_remove')}</button>}
          </li>
        ))}
      </ul>
      {can && <TableFormatEditor tables={d.tables} write={d.write} save={d.save} />}
      {del && (
        <FormDialog open onClose={() => setDel(null)} testid="fmt-defaults-dialog" title={t('fmt.default_remove_title')} busy={d.save.isPending} error={d.save.isError ? errText(d.save.error, t) : null}
          onSubmit={(reason) => d.write(del, null, reason, () => { toast(t('settings.audited')); setDel(null); })}>
          <p className="text-sm text-mute">{t('fmt.default_remove_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}

type Listed = { screen: string; title: string; cols: CatCol[] };

/** Settings > Screens > Tables: choose a table and edit its default rules. The columns come from the catalogue (see lib/tableCatalogue.ts). */
function TableFormatEditor({ tables, write, save }: { tables: Record<string, FormatRule[]>; write: ReturnType<typeof useTableDefaults>['write']; save: ReturnType<typeof useTableDefaults>['save'] }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const recorded = useRecordedTables();
  const regDefs = useRegisterDefs().data;
  const lang = i18n.language;
  const list = useMemo<Listed[]>(() => {
    const out = new Map<string, Listed>();
    for (const r of registeredScreens()) out.set(r.screen, { screen: r.screen, title: r.titleKey ? t(r.titleKey) : r.screen, cols: staticFormatCols(r.screen, t) });
    for (const d of regDefs ?? []) out.set(`register-${d.register_key}`, { screen: `register-${d.register_key}`, title: (lang === 'ar' && d.name_ar) || d.name_en, cols: registerFormatCols(d.fields, lang) });
    for (const e of Object.values(recorded)) if (!out.has(e.screen)) out.set(e.screen, { screen: e.screen, title: e.title ?? e.screen, cols: e.cols });
    return [...out.values()].filter((x) => x.cols.length).sort((a, b) => a.title.localeCompare(b.title));
  }, [recorded, regDefs, lang, t]);
  const [pick, setPick] = useState('');
  const [draft, setDraft] = useState<{ screen: string; rules: FormatRule[] } | null>(null);
  const [ask, setAsk] = useState(false);
  const cur = list.find((x) => x.screen === pick) ?? null;
  const rules = draft && draft.screen === pick ? draft.rules : (tables[pick] ?? []);
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="fmt-editor">
      <label className="block text-sm font-semibold">{t('fmt.editor_table')}
        <select className="input mt-1 font-normal" data-testid="fmt-editor-table" value={pick} onChange={(e) => { setPick(e.target.value); setDraft(null); }}>
          <option value="">{t('fmt.editor_choose')}</option>
          {list.map((x) => <option key={x.screen} value={x.screen}>{x.title}{tables[x.screen]?.length ? ` (${tables[x.screen]!.length})` : ''}</option>)}
        </select>
      </label>
      <p className="text-xs text-mute" data-testid="fmt-editor-note">{t('fmt.editor_note')}</p>
      {cur && (
        <>
          <FormatRulesEditor testid="fmt-editor-rules" rules={rules} cols={cur.cols} onChange={(r) => setDraft({ screen: pick, rules: r })} />
          <button type="button" className="btn btn-accent" data-testid="fmt-editor-save" disabled={!draft || draft.screen !== pick} onClick={() => setAsk(true)}>{t('common.save')}</button>
        </>
      )}
      {ask && cur && (
        <FormDialog open onClose={() => setAsk(false)} testid="fmt-editor-dialog" title={t('fmt.default_set_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => write(cur.screen, rules, reason, () => { toast(t('settings.audited')); setAsk(false); setDraft(null); })}>
          <p className="text-sm text-mute">{t('fmt.default_set_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}
