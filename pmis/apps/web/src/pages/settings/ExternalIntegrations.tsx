import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useM365Copy, useM365CreateFolder, useM365DeleteItem, useM365Download, useM365Invite, useM365Items, useM365LinkDecision, useM365Links, useM365OAuthCallback, useM365OAuthStart, useM365Permissions, useM365ProcessQueue, useM365ShareLink, useM365Status, useM365Test, useM365Upload, useSaveExternalIntegration, useTeamsMessages, useTeamsNotify, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'bool' | 'number'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  sharepoint: [
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'auth_mode', label: 'extint.auth_mode', type: 'select', options: [{ value: 'client_credentials', label: 'extint.auth_app' }, { value: 'delegated_refresh', label: 'extint.auth_delegated' }] },
    { key: 'cloud', label: 'extint.cloud', type: 'select', options: ['global', 'gcc', 'gcc_high', 'dod', 'china'].map((v) => ({ value: v, label: `extint.cloud_${v}` })) },
    { key: 'site_hostname', label: 'extint.site_hostname', type: 'text' },
    { key: 'site_path', label: 'extint.site_path', type: 'text' },
    { key: 'drive_id', label: 'extint.drive_id', type: 'text' },
    { key: 'root_folder', label: 'extint.root_folder', type: 'text' },
    { key: 'decision_folder', label: 'extint.decision_folder', type: 'text' },
    { key: 'auto_link_decisions', label: 'extint.auto_link_decisions', type: 'bool' },
    { key: 'sharing_scope', label: 'extint.sharing_scope', type: 'select', options: ['anonymous', 'organization', 'users'].map((v) => ({ value: v, label: `extint.scope_${v}` })) },
    { key: 'sharing_type', label: 'extint.sharing_type', type: 'select', options: ['view', 'edit', 'embed'].map((v) => ({ value: v, label: `extint.share_${v}` })) },
    { key: 'max_upload_mb', label: 'extint.max_upload_mb', type: 'number' },
    { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
  ],
  onedrive: [
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'auth_mode', label: 'extint.auth_mode', type: 'select', options: [{ value: 'client_credentials', label: 'extint.auth_app' }, { value: 'delegated_refresh', label: 'extint.auth_delegated' }] },
    { key: 'cloud', label: 'extint.cloud', type: 'select', options: ['global', 'gcc', 'gcc_high', 'dod', 'china'].map((v) => ({ value: v, label: `extint.cloud_${v}` })) },
    { key: 'user_principal_name', label: 'extint.user_principal_name', type: 'text' },
    { key: 'drive_id', label: 'extint.drive_id', type: 'text' },
    { key: 'root_folder', label: 'extint.root_folder', type: 'text' },
    { key: 'decision_folder', label: 'extint.decision_folder', type: 'text' },
    { key: 'auto_link_decisions', label: 'extint.auto_link_decisions', type: 'bool' },
    { key: 'sharing_scope', label: 'extint.sharing_scope', type: 'select', options: ['anonymous', 'organization', 'users'].map((v) => ({ value: v, label: `extint.scope_${v}` })) },
    { key: 'sharing_type', label: 'extint.sharing_type', type: 'select', options: ['view', 'edit', 'embed'].map((v) => ({ value: v, label: `extint.share_${v}` })) },
    { key: 'max_upload_mb', label: 'extint.max_upload_mb', type: 'number' },
    { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
  ],
  // __MORE_KIND_FIELDS__
};

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const [enabled, setEnabled] = useState(item.enabled);
  const [config, setConfig] = useState<Record<string, unknown>>(item.config);
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || secret !== '' || clearSecret;
  const setField = (key: string, value: unknown) => setConfig((c) => ({ ...c, [key]: value }));
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-card-${item.kind}`}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t(`extint.kind_${item.kind}`)}</h3>
          <p className="text-sm text-mute">{t(`extint.desc_${item.kind}`)}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span>{t('extint.enabled')}</span>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label={t('extint.enabled')} />
          <span className="text-mute">{enabled ? t('extint.on') : t('extint.off')}</span>
        </label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="mb-1 block font-medium">{t(f.label)}</span>
            {f.type === 'text' && (
              <input className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'bool' && (
              <input type="checkbox" checked={config[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} aria-label={t(f.label)} />
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" min={1} max={100} value={typeof config[f.key] === 'number' ? String(config[f.key]) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'multi' && (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(f.options ?? []).map((o) => {
                  const cur = Array.isArray(config[f.key]) ? (config[f.key] as string[]) : [];
                  return (
                    <label key={o.value} className="flex items-center gap-1">
                      <input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => setField(f.key, e.target.checked ? [...cur, o.value] : cur.filter((v) => v !== o.value))} />
                      {t(o.label)}
                    </label>
                  );
                })}
              </div>
            )}
          </label>
        ))}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config, secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="teams-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-teams">
      <h3 className="font-semibold">{t('extint.kind_teams')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">{t('extint.message_format')}</span>
          <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid="extint-teams-notify" onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.messages')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.title}</span>
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function M365Activity({ kind, ar }: { kind: string; ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useM365Status(kind);
  const test = useM365Test(kind);
  const enabled = status.data?.enabled === true;
  const items = useM365Items(kind, enabled);
  const links = useM365Links(kind);
  const createFolder = useM365CreateFolder(kind);
  const upload = useM365Upload(kind);
  const shareLink = useM365ShareLink(kind);
  const linkDecision = useM365LinkDecision(kind);
  const processQueue = useM365ProcessQueue(kind);
  const download = useM365Download(kind);
  const copyItem = useM365Copy(kind);
  const deleteItem = useM365DeleteItem(kind);
  const permissions = useM365Permissions(kind);
  const invite = useM365Invite(kind);
  const oauthStart = useM365OAuthStart(kind);
  const oauthCallback = useM365OAuthCallback(kind);
  const [inviteEmail, setInviteEmail] = useState('');
  const [permCount, setPermCount] = useState<number | null>(null);
  const [folderName, setFolderName] = useState('');
  const [decisionId, setDecisionId] = useState('');
  const [sharedUrl, setSharedUrl] = useState('');
  const [pending, setPending] = useState<{ run: (reason: string) => Promise<void> } | null>(null);
  const ask = (run: (reason: string) => Promise<void>) => setPending({ run });
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-activity-${kind}`}>
      <h3 className="font-semibold">{t(`extint.kind_${kind}`)}</h3>
      <p className="text-sm text-mute">
        {enabled ? t('extint.on') : t('extint.off')}
        {status.data?.last_test ? ` · ${t('extint.last_test')}: ${status.data.last_test.ok ? t('extint.test_ok') : t('extint.test_failed')} · ${fmtDateTime(status.data.last_test.tested_at, ar ? 'ar' : 'en')}` : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" disabled={!enabled || test.isPending} onClick={() => ask(async (reason) => { await test.mutateAsync({ reason }); toast(t('extint.test_ok')); })}>{t('extint.test_connection')}</button>
        <button className="btn" disabled={!enabled || processQueue.isPending} onClick={() => ask(async (reason) => { const r = await processQueue.mutateAsync({ reason }); toast(`${r.done}/${r.queued}`); })}>{t('extint.process_queue')}</button>
        <button className="btn" disabled={oauthStart.isPending} onClick={() => ask(async (reason) => { const r = await oauthStart.mutateAsync({ reason }); window.open(r.authorize_url, '_blank', 'noopener'); })}>{t('extint.connect_oauth')}</button>
        <button className="btn" disabled={oauthCallback.isPending} onClick={() => {
          const params = new URLSearchParams(window.location.search);
          const code = params.get('code') ?? '';
          const state = params.get('state') ?? '';
          if (!code || !state) { toast(t('extint.oauth_no_code')); return; }
          ask(async (reason) => { await oauthCallback.mutateAsync({ code, state, reason }); toast(t('extint.connected')); });
        }}>{t('extint.finish_oauth')}</button>
      </div>
      {test.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error, t)}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); ask(async (reason) => { await createFolder.mutateAsync({ name: folderName, reason }); setFolderName(''); toast(t('settings.audited')); }); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.folder_name')}</span>
          <input className="input w-full" value={folderName} onChange={(e) => setFolderName(e.target.value)} required />
        </label>
        <div className="flex items-end"><button className="btn" type="submit" disabled={!enabled || !folderName || createFolder.isPending}>{t('extint.create_folder')}</button></div>
      </form>
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">{t('extint.upload_file')}</span>
        <input className="input w-full" type="file" disabled={!enabled || upload.isPending} onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          ask(async (reason) => {
            const buf = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            buf.forEach((byte) => { binary += String.fromCharCode(byte); });
            await upload.mutateAsync({ name: file.name, content_base64: btoa(binary), content_type: file.type || undefined, reason });
            toast(t('settings.audited'));
          });
        }} />
      </label>
      {upload.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(upload.error, t)}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); ask(async (reason) => { await linkDecision.mutateAsync({ decision_id: decisionId, reason }); setDecisionId(''); toast(t('settings.audited')); }); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.decision_id')}</span>
          <input className="input w-full" value={decisionId} onChange={(e) => setDecisionId(e.target.value)} required />
        </label>
        <div className="flex items-end"><button className="btn" type="submit" disabled={!enabled || !decisionId || linkDecision.isPending}>{t('extint.link_decision')}</button></div>
      </form>
      {linkDecision.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(linkDecision.error, t)}</p>}
      <h4 className="mt-4 font-semibold">{t('extint.files')}</h4>
      {!enabled || !items.data || items.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_files')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {items.data.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{item.name}</span>
                <span className="text-mute"> · {item.is_folder ? t('extint.folder') : t('extint.file')}{item.modified_at ? ` · ${fmtDateTime(item.modified_at, ar ? 'ar' : 'en')}` : ''}</span>
              </span>
              <span className="flex gap-2">
                {item.web_url && <a className="btn" href={item.web_url} target="_blank" rel="noreferrer">{t('extint.open')}</a>}
                <button className="btn" disabled={shareLink.isPending} onClick={() => ask(async (reason) => { const r = await shareLink.mutateAsync({ item_id: item.id, reason }); setSharedUrl(r.link.webUrl ?? ''); })}>{t('extint.share')}</button>
                {!item.is_folder && <button className="btn" disabled={download.isPending} onClick={async () => { const r = await download.mutateAsync({ item_id: item.id }); window.open(r.download_url, '_blank', 'noopener'); }}>{t('extint.download')}</button>}
                <button className="btn" disabled={copyItem.isPending} onClick={() => ask(async (reason) => { await copyItem.mutateAsync({ item_id: item.id, reason }); toast(t('settings.audited')); })}>{t('extint.copy')}</button>
                <button className="btn" disabled={permissions.isPending} onClick={async () => { const r = await permissions.mutateAsync({ item_id: item.id }); setPermCount(r.items.length); }}>{t('extint.permissions')}</button>
                <button className="btn" disabled={!inviteEmail || invite.isPending} onClick={() => ask(async (reason) => { await invite.mutateAsync({ item_id: item.id, email: inviteEmail, reason }); toast(t('settings.audited')); })}>{t('extint.invite')}</button>
                <button className="btn" disabled={deleteItem.isPending} onClick={() => ask(async (reason) => { await deleteItem.mutateAsync({ item_id: item.id, reason }); toast(t('settings.audited')); })}>{t('extint.delete_item')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {sharedUrl && <p className="mt-2 break-all text-sm">{sharedUrl}</p>}
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">{t('extint.invite_email')}</span>
        <input className="input w-full" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
      </label>
      {permCount !== null && <p className="mt-2 text-sm">{t('extint.permissions')}: {permCount}</p>}
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {!links.data || links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((link) => (
            <li key={link.id} className="py-2 text-sm">
              <span className="font-medium">{link.name}</span>
              <span className="text-mute"> · {link.entity_type} · {link.local_id} · {fmtDateTime(link.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pending !== null} onClose={() => setPending(null)} title={t(`extint.kind_${kind}`)} testid={`extint-m365-${kind}`} onSubmit={async (reason) => {
        await pending?.run(reason);
        setPending(null);
      }} />
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'sharepoint' || kind === 'onedrive') return <M365Activity kind={kind} ar={ar} />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619-9622): all kinds, off by default, admin-activated. */
export function ExternalIntegrations() {
  const { t, i18n } = useTranslation();
  const list = useExternalIntegrations();
  if (!list.data) return <QueryFallback queries={[list]} testid="extint-loading" />;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-5 p-4" data-testid="page-external-integrations">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PlugZap size={16} aria-hidden />{t('extint.title')}</h2>
        <p className="text-sm text-mute">{t('extint.note')}</p>
      </div>
      {list.data.items.map((item) => <IntegrationCard key={item.kind} item={item} />)}
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} kind={item.kind} ar={ar} />)}
    </section>
  );
}
