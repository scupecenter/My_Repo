import * as Popover from '@radix-ui/react-popover';
import { BookOpen, CircleHelp, Keyboard, LifeBuoy, Route, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useLoginCfg } from '@/lib/loginCfg';
import { WhatsNewDot } from '@/pages/WhatsNew';

/**
 * The Help menu of the top bar (next to the bell): Guide, Keyboard shortcuts, Quick tour, What's new and the support links. It only opens things that already exist
 * (the Guide and What's new pages, the shortcut list, the tour); the support links are the ones an admin keeps in Settings > Login page (`support_links`), shown here
 * too, so there is one list and no second setting. Nothing here reads or changes a permission.
 */
export function HelpMenu() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const links = useLoginCfg()?.support_links ?? [];
  const ar = i18n.language === 'ar';
  const item = 'btn w-full justify-start';
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="btn" data-testid="topbar-help" aria-label={t('help.menu')} title={t('help.menu')}><CircleHelp size={16} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid="help-menu" className="card z-50 w-60 p-2">
          <Popover.Close asChild><button className={item} data-testid="help-guide" onClick={() => nav('/guide')}><BookOpen size={14} />{t('top.guide')}</button></Popover.Close>
          <Popover.Close asChild><button className={item} data-testid="help-shortcuts" onClick={() => window.dispatchEvent(new Event('sham:shortcuts'))}><Keyboard size={14} />{t('help.shortcuts')}</button></Popover.Close>
          <Popover.Close asChild><button className={item} data-testid="help-tour" onClick={() => window.dispatchEvent(new Event('sham:tour'))}><Route size={14} />{t('help.tour')}</button></Popover.Close>
          <Popover.Close asChild><button className={item} data-testid="help-whats-new" onClick={() => nav('/whats-new')}><Sparkles size={14} />{t('top.whats_new')}<WhatsNewDot /></button></Popover.Close>
          {links.length > 0 && (
            <div className="mt-1 border-t border-line pt-1" data-testid="help-support">
              {links.map((l, i) => (
                <a key={i} className={item} data-testid={`help-support-${i}`} href={l.url} target="_blank" rel="noopener noreferrer"><LifeBuoy size={14} />{(ar ? l.label_ar || l.label_en : l.label_en) || l.url}</a>
              ))}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
