import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Eye, EyeOff, MessagesSquare, LayoutDashboard, Share2, Table2, X } from 'lucide-react';
import { useMe } from '@/api/hooks';
import { useUpdateMyProfile } from '@/api/profile';
import { useHideLinkPreview, useLinkPreviewFeatures } from '@/api/msg';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';
import { UNDO_MS } from '@/lib/optimistic';
import type { LinkPreview } from '@/api/types';

/** The host label under a card, from the normalized URL. */
function domainOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

const KIND_ICON = { thread: MessagesSquare, 'register-record': Table2, dashboard: LayoutDashboard, 'shared-dashboard': Share2 } as const;

/**
 * 8074 (design docs/spec/connect-link-previews.md): the preview cards under a message bubble. `pending` shows a
 * skeleton, `failed`/`refused` render nothing (the plain link in the body stays), a card I dismissed for myself never
 * shows. The sender's x removes the card for everyone with Undo (the hide door, `hidden: false` brings it back); the
 * reader's menu (dismiss, images) is personal and silent in ui_prefs.connect - merged, never replaced, because the
 * profile door replaces the connect object as a unit. Internal cards (a thread, a register record, a dashboard)
 * resolve on the server per reader; `no_access` is a generic card, never data.
 */
export function LinkPreviewCards({ cards, threadId, messageId, meId, own, testid }: {
  cards: LinkPreview[]; threadId: string; messageId: string; meId: string | undefined; own: boolean; testid: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const update = useUpdateMyProfile();
  const hide = useHideLinkPreview(threadId);
  const f = useLinkPreviewFeatures();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const connect = (me.data?.user.ui_prefs as { connect?: Record<string, unknown> } | undefined)?.connect ?? {};
  const dismissed = Array.isArray(connect.dismissed_previews) ? (connect.dismissed_previews as string[]) : [];
  const orgImages = f.data?.show_images !== false;
  const showImages = typeof connect.preview_images === 'boolean' ? connect.preview_images : orgImages;

  /** Merge over the stored connect object: the profile door replaces it as a unit. */
  const writeConnect = (patch: Record<string, unknown>) => {
    const version = me.data?.user.version;
    if (version === undefined) return;
    update.mutate({ version: Number(version), patch: { ui_prefs: { connect: { ...connect, ...patch } } } }, {
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };
  const dismiss = (hash: string) => {
    setMenuFor(null);
    writeConnect({ dismissed_previews: [...dismissed.filter((h) => h !== hash), hash].slice(-200) });
  };
  const removeForEveryone = (c: LinkPreview) => {
    hide.mutate({ id: messageId, url_hash: c.url_hash, hidden: true }, {
      onSuccess: () => toast(t('lp.hidden_for_everyone'), 'ok', { ms: UNDO_MS, action: { label: t('common.undo'), onClick: () => hide.mutate({ id: messageId, url_hash: c.url_hash, hidden: false }, { onError: (e) => toast(errText(e, t), 'err') }) } }),
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };

  const shown = cards.filter((c) => (c.state === 'pending' || c.state === 'ready') && !dismissed.includes(c.url_hash));
  if (!shown.length || !meId) return null;
  return (
    <div className="mt-1 flex flex-col items-start gap-1" data-testid={`${testid}-previews`}>
      {shown.map((c) => (
        <div key={c.url_hash} className="relative w-full max-w-md rounded-md border border-line bg-card2 p-2 text-start" data-testid={`${testid}-preview-${c.url_hash.slice(0, 12)}`}>
          {c.state === 'pending' ? (
            <div className="animate-pulse" data-testid={`${testid}-preview-loading`} aria-label={t('lp.loading')}>
              <div className="mb-1 h-3 w-24 rounded bg-line" />
              <div className="h-3 w-3/4 rounded bg-line" />
            </div>
          ) : c.no_access === true ? (
            <div className="flex items-center gap-2 text-sm text-mute" data-testid={`${testid}-preview-no-access`}>
              <EyeOff size={14} aria-hidden />
              <span>{t('lp.no_access')}</span>
              {c.internal_kind && <span className="chip bg-card text-mute">{t(`lp.kind_${c.internal_kind.replace('-', '_')}`)}</span>}
            </div>
          ) : (
            <a href={c.url} target={c.source === 'internal' ? '_self' : '_blank'} rel="noreferrer noopener" className="flex gap-2 hover:bg-hover" data-testid={`${testid}-preview-link`}>
              {showImages && c.image_url && <img src={c.image_url} alt="" width={56} height={56} className="h-14 w-14 shrink-0 rounded object-cover" loading="lazy" />}
              <span className="min-w-0">
                {c.internal_kind && (() => { const Icon = KIND_ICON[c.internal_kind]; return <span className="chip mb-0.5 bg-card text-mute"><Icon size={10} aria-hidden />{t(`lp.kind_${c.internal_kind.replace('-', '_')}`)}</span>; })()}
                <span className="block truncate text-sm font-semibold text-ink">{c.title ?? c.site_name ?? domainOf(c.url)}</span>
                {c.description && <span className="line-clamp-2 block text-xs text-mute">{c.description}</span>}
                <span className="mt-0.5 flex items-center gap-1 text-xs text-mute"><ExternalLink size={10} aria-hidden />{c.site_name ?? domainOf(c.url)}</span>
              </span>
            </a>
          )}
          <span className="absolute end-1 top-1 flex gap-1">
            {own && c.state === 'ready' && (
              <button type="button" className="btn bg-card px-1 py-0.5" data-testid={`${testid}-preview-hide`} aria-label={t('lp.hide_for_everyone')} title={t('lp.hide_for_everyone')}
                disabled={hide.isPending} onClick={() => removeForEveryone(c)}><X size={11} /></button>
            )}
            {c.state === 'ready' && (
              <button type="button" className="btn bg-card px-1 py-0.5" data-testid={`${testid}-preview-menu`} aria-label={t('lp.menu')} aria-expanded={menuFor === c.url_hash}
                onClick={() => setMenuFor((v) => (v === c.url_hash ? null : c.url_hash))}>⋯</button>
            )}
          </span>
          {menuFor === c.url_hash && (
            <div role="menu" className="absolute end-1 top-8 z-10 flex flex-col rounded-md border border-line bg-card p-1 shadow-lg" data-testid={`${testid}-preview-menu-list`}>
              <button type="button" role="menuitem" className="rounded px-2 py-1 text-start text-xs hover:bg-hover" data-testid={`${testid}-preview-dismiss`} onClick={() => dismiss(c.url_hash)}>{t('lp.dismiss')}</button>
              <button type="button" role="menuitem" className="rounded px-2 py-1 text-start text-xs hover:bg-hover" data-testid={`${testid}-preview-images`}
                onClick={() => { setMenuFor(null); writeConnect({ preview_images: !showImages }); }}>
                {showImages ? <><EyeOff size={10} aria-hidden /> {t('lp.hide_images')}</> : <><Eye size={10} aria-hidden /> {t('lp.show_images')}</>}
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
