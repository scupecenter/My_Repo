import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHeaderAliases, useSaveHeaderAlias, type ImportHeaderAliasInput } from '@/api/headerAliases';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Imports > Column names (migration 1621, contract 0.15.1621). A column name written in a file and the register column it means. The register import reads the
 * Settings > Imports > Column names (migration 3999, contract 0.15.3999). A column name written in a file and the register column it means. The register import reads the
 * file's own names first and then these, so a name added here never changes what a file already read. Same right as the other import aliases; switched off, never deleted.
 */
export function HeaderAliases() {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useHeaderAliases();
  const save = useSaveHeaderAlias();
  const [f, setF] = useState({ register: '', template_header: '', alias: '' });
  const [pending, setPending] = useState<Omit<ImportHeaderAliasInput, 'reason'> | null>(null);
  const canEdit = list.data?.can_edit ?? false;
  const input = (k: keyof typeof f, label: string) => (
    <label className="text-sm font-semibold">{label}<input className="input mt-1 font-normal" data-testid={`ha-${k}`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-header-aliases">
      <h2 className="font-bold">{t('headerAliases.title')}</h2>
      <p className="text-sm text-mute">{t('headerAliases.note')}</p>
      {!list.data && <QueryFallback queries={[list]} testid="ha-loading" />}
      <QueryFallback queries={[list]} testid="ha-loading" />
      {list.data && (
        <ul data-testid="ha-list">
          {list.data.items.map((x) => (
            <li key={`${x.register}.${x.alias}`} className="flex items-center gap-2 text-sm">
              <span className="mono text-xs">{x.register}</span> {x.template_header} &larr; {x.label}
              {!x.is_active && <span className="text-xs text-mute">{t('headerAliases.off')}</span>}
              {canEdit && <button className="btn btn-sm" onClick={() => setPending({ register: x.register, template_header: x.template_header, alias: x.label, is_active: !x.is_active })}>{x.is_active ? t('headerAliases.switch_off') : t('headerAliases.switch_on')}</button>}
            </li>
          ))}
          {!list.data.items.length && <li className="text-sm text-mute">{t('headerAliases.none')}</li>}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          {input('register', t('headerAliases.register'))}
          {input('template_header', t('headerAliases.column'))}
          {input('alias', t('headerAliases.written'))}
          <button className="btn" data-testid="ha-add" disabled={!f.register.trim() || !f.template_header.trim() || !f.alias.trim()} onClick={() => setPending({ register: f.register.trim(), template_header: f.template_header.trim(), alias: f.alias.trim(), is_active: true })}>{t('headerAliases.add')}</button>
        </div>
      )}
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="ha-dialog" title={t('headerAliases.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...pending, reason }, { onSuccess: () => { toast(t('settings.audited')); setPending(null); setF({ register: '', template_header: '', alias: '' }); } })} />
      )}
    </section>
  );
}
