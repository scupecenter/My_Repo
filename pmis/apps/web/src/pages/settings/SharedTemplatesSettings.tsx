import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import {
  useRecordTemplateOps, useRecordTemplates, useSharedTemplateOps, useSharedTemplates,
  type RecordTemplate, type SharedRecordTemplate,
} from '@/api/recordTemplates';
import { useRegisterDefs } from '@/api/registers';
import { useUiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { ICON_PROPS, ICONS } from '@/lib/icons';
import { isAdmin } from '@/lib/perm';
import { fmtDateTime } from '@/lib/time';

type DialogState =
  | { kind: 'rename'; tpl: SharedRecordTemplate }
  | { kind: 'hide'; tpl: SharedRecordTemplate }
  | { kind: 'share'; tpl: RecordTemplate }
  | null;

/**
 * Settings, Registers, Shared templates (WH-26 on ENG-9b): the library behind "Start from a template". Shared templates
 * can be renamed, hidden and copied to my templates; my templates can be shared. Rename, hide and share write a shared
 * template, so they need an admin.settings edit grant and a reason (the server enforces both); Copy to mine writes a
 * personal template and needs neither. Nothing here creates a template from scratch: that stays in the record form's
 * template bar.
 */
export function SharedTemplatesSettings() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const me = useMe(true).data;
  const features = useUiFeatures();
  const defs = useRegisterDefs();
  const [reg, setReg] = useState('');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [newName, setNewName] = useState('');
  const key = reg || defs.data?.[0]?.register_key || '';
  const shared = useSharedTemplates(key);
  const mine = useRecordTemplates(key);
  const sharedOps = useSharedTemplateOps(key);
  const myOps = useRecordTemplateOps(key);
  const onError = (e: unknown) => toast(errText(e, t));
  // The server checks an all-regions admin.settings edit grant on every shared write; the buttons are hidden without it.
  const mayManage = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'admin.settings' && (g.action as string) === 'edit');
  const off = features.shared_templates?.enabled === false;

  const regName = (k: string) => {
    const d = defs.data?.find((x) => x.register_key === k);
    return d ? (ar && d.name_ar ? d.name_ar : d.name_en) : k;
  };
  const tplName = (tpl: RecordTemplate) => (tpl.record_type ? `${tpl.name} (${tpl.record_type})` : tpl.name);

  if (!defs.data) return <section className="card p-4" data-testid="page-shared-tpl-settings"><QueryFallback queries={[defs]} testid="st-loading" /></section>;

  const copyToMine = (tpl: SharedRecordTemplate) =>
    myOps.save.mutate({ register_key: key, name: tpl.name, record_type: tpl.record_type, data: tpl.data }, { onError });

  return (
    <section className="card space-y-3 p-4" data-testid="page-shared-tpl-settings">
      <h2 className="text-lg font-bold">{t('settings.section_registers_shared-tpl')}</h2>
      <p className="text-sm text-mute">{t('sharedTpl.hint')}</p>
      {off ? <p className="text-sm text-mute" data-testid="st-off">{t('sharedTpl.off')}</p> : null}
      <div className="flex flex-wrap gap-1" aria-label={t('sharedTpl.pick_register')}>
        {defs.data.map((d) => (
          <button key={d.register_key} type="button" className={`btn ${key === d.register_key ? 'btn-accent' : ''}`} data-testid={`st-reg-${d.register_key}`} onClick={() => setReg(d.register_key)}>
            {regName(d.register_key)}
          </button>
        ))}
      </div>
      {!key || !shared.data || !mine.data ? <QueryFallback queries={[shared, mine]} testid="st-tpl-loading" /> : (
        <>
          <h3 className="font-bold">{t('sharedTpl.shared')}</h3>
          {!shared.data.length ? <p className="text-sm text-mute" data-testid="st-shared-empty">{t('sharedTpl.shared_empty')}</p> : (
            <ul className="space-y-1">
              {shared.data.map((tpl) => (
                <li key={tpl.id} className="flex items-center gap-2 rounded border border-line p-2" data-testid={`st-shared-${tpl.name}`}>
                  <span className="font-medium">{tplName(tpl)}</span>
                  <span className="text-xs text-mute">{fmtDateTime(tpl.updated_at)}</span>
                  <span className="ms-auto flex gap-1">
                    <Tip text={t('sharedTpl.copy_tip')}><button type="button" className="btn px-2 py-1" aria-label={t('sharedTpl.copy_tip')} data-testid={`st-copy-${tpl.name}`} disabled={myOps.save.isPending} onClick={() => copyToMine(tpl)}><ICONS.copy {...ICON_PROPS} /></button></Tip>
                    {mayManage ? (
                      <>
                        <Tip text={t('sharedTpl.rename_tip')}><button type="button" className="btn px-2 py-1" aria-label={t('sharedTpl.rename_tip')} data-testid={`st-rename-${tpl.name}`} onClick={() => { setNewName(tpl.name); setDialog({ kind: 'rename', tpl }); }}><ICONS.edit {...ICON_PROPS} /></button></Tip>
                        <Tip text={t('sharedTpl.hide_tip')}><button type="button" className="btn px-2 py-1" aria-label={t('sharedTpl.hide_tip')} data-testid={`st-hide-${tpl.name}`} onClick={() => setDialog({ kind: 'hide', tpl })}><ICONS.hide {...ICON_PROPS} /></button></Tip>
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h3 className="font-bold">{t('sharedTpl.mine')}</h3>
          {!mine.data.length ? <p className="text-sm text-mute" data-testid="st-mine-empty">{t('sharedTpl.mine_empty')}</p> : (
            <ul className="space-y-1">
              {mine.data.map((tpl) => (
                <li key={tpl.id} className="flex items-center gap-2 rounded border border-line p-2" data-testid={`st-mine-${tpl.name}`}>
                  <span className="font-medium">{tplName(tpl)}</span>
                  <span className="text-xs text-mute">{fmtDateTime(tpl.updated_at)}</span>
                  {mayManage ? (
                    <span className="ms-auto">
                      <Tip text={t('sharedTpl.share_tip')}><button type="button" className="btn px-2 py-1" aria-label={t('sharedTpl.share_tip')} data-testid={`st-share-${tpl.name}`} onClick={() => setDialog({ kind: 'share', tpl })}><ICONS.share {...ICON_PROPS} /></button></Tip>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FormDialog open={dialog?.kind === 'rename'} onClose={() => setDialog(null)} title={t('sharedTpl.rename_title')} testid="st-rename-dialog" busy={sharedOps.save.isPending} onSubmit={(reason) => {
        if (dialog?.kind !== 'rename') return;
        const tpl = dialog.tpl;
        sharedOps.save.mutate({ id: tpl.id, register_key: key, name: newName.trim() || tpl.name, record_type: tpl.record_type, data: tpl.data, reason }, { onSuccess: () => setDialog(null), onError });
      }}>{dialog?.kind === 'rename' ? (
        <label className="block text-sm">{t('sharedTpl.rename_name')}
          <input className="input mt-1 w-full" data-testid="st-rename-name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        </label>
      ) : null}</FormDialog>
      <FormDialog open={dialog?.kind === 'hide'} onClose={() => setDialog(null)} title={t('sharedTpl.hide_title')} testid="st-hide-dialog" busy={sharedOps.archive.isPending} onSubmit={(reason) => {
        if (dialog?.kind !== 'hide') return;
        sharedOps.archive.mutate({ id: dialog.tpl.id, reason }, { onSuccess: () => setDialog(null), onError });
      }}>{dialog?.kind === 'hide' ? <p className="text-sm">{tplName(dialog.tpl)}</p> : null}</FormDialog>
      <FormDialog open={dialog?.kind === 'share'} onClose={() => setDialog(null)} title={t('sharedTpl.share_title')} testid="st-share-dialog" busy={sharedOps.save.isPending} onSubmit={(reason) => {
        if (dialog?.kind !== 'share') return;
        const tpl = dialog.tpl;
        sharedOps.save.mutate({ register_key: key, name: tpl.name, record_type: tpl.record_type, data: tpl.data, reason }, { onSuccess: () => setDialog(null), onError });
      }}>{dialog?.kind === 'share' ? <p className="text-sm">{tplName(dialog.tpl)}</p> : null}</FormDialog>
    </section>
  );
}
