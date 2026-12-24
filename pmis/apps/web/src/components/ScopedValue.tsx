import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useMe } from '@/api/hooks';
import { useDeleteScopedSetting, useResolvedSetting, type ScopedOwner } from '@/api/scopedSettings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * The scope and inheritance of one scoped setting (must-have م-11, P2-2): "Effective value from: Project X /
 * Organization / Default", a link to the scoped settings page, and a "Remove override" button when the winning
 * layer is an override (user, device or project). The value is resolved by GET /settings/resolved; the button
 * deletes that layer through DELETE /settings/scoped with a reason. PMO pages mount the same component with
 * scopeKind "pmo" and ownerName set to the portfolio or project name.
 */
export function ScopedValue({ settingKey, project, device, ownerName, scopeKind = 'settings', ownerKind = 'project' }: {
  settingKey: string;
  project?: string;
  device?: string;
  ownerName?: string;
  scopeKind?: 'settings' | 'pmo';
  /** What the project-scope owner is for a PMO setting: a portfolio or a project (P2-2). */
  ownerKind?: 'portfolio' | 'project';
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe(true);
  const owner: ScopedOwner = { project, device };
  const q = useResolvedSetting(settingKey, owner);
  const del = useDeleteScopedSetting();
  const [open, setOpen] = useState(false);
  if (q.isPending) return null;
  const scope = q.data?.scope ?? null;
  const label =
    scope === 'user' ? t('scopedValue.from_user')
    : scope === 'device' ? t('scopedValue.from_device')
    : scope === 'project' ? (scopeKind === 'pmo' && ownerKind === 'portfolio'
        ? t('scopedValue.from_portfolio', { name: ownerName ?? project ?? '' })
        : t('scopedValue.from_project', { name: ownerName ?? project ?? '' }))
    : scope === 'global' ? t('scopedValue.from_organization')
    : t('scopedValue.from_default');
  const removable =
    (scope === 'user' && !!me.data?.user.id) ||
    (scope === 'device' && !!device) ||
    (scope === 'project' && !!project);
  const removeInput =
    scope === 'user' ? { key: settingKey, scope: 'user' as const, user: me.data!.user.id }
    : scope === 'device' ? { key: settingKey, scope: 'device' as const, device: device! }
    : scope === 'project' ? { key: settingKey, scope: 'project' as const, project: project! }
    : null;
  return (
    <p className="text-sm text-mute" data-testid={`scoped-value-${settingKey}`}>
      {t('scopedValue.effective', { scope: label })}
      {' '}
      <Link to="/admin/settings/data/scoped" className="underline" data-testid={`scoped-value-open-${settingKey}`}>{t('scopedValue.open')}</Link>
      {removable && removeInput && (
        <>
          {' '}
          <button type="button" className="btn px-2 py-0 text-xs" data-testid={`scoped-value-remove-${settingKey}`} onClick={() => { del.reset(); setOpen(true); }}>{t('scopedValue.remove')}</button>
          {open && (
            <FormDialog open onClose={() => setOpen(false)} testid="scoped-value-dialog" danger title={t('scopedValue.remove_title', { key: settingKey })} busy={del.isPending}
              error={del.isError ? errText(del.error, t) : null}
              onSubmit={(reason) => del.mutate({ ...removeInput, reason }, {
                onSuccess: () => {
                  toast(t('settings.audited'));
                  setOpen(false);
                  void qc.invalidateQueries({ queryKey: ['resolvedSetting', settingKey] });
                },
              })}>
              <p className="text-sm text-mute">{t('scopedValue.remove_note', { scope: label })}</p>
            </FormDialog>
          )}
        </>
      )}
    </p>
  );
}
