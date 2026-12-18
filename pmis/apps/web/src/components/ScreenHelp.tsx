import * as Popover from '@radix-ui/react-popover';
import { BookOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useKbList, useKbSettings } from '@/api/knowledgeBase';

/**
 * Top-bar Help button of the Knowledge Base (N-135): it appears only while the module and its Help button are on in Settings, and only on a screen
 * that has at least one page the person may read. It lists those pages; each opens in the Knowledge Base. Nothing is shown otherwise.
 */
export function ScreenHelp() {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const s = useKbSettings();
  const on = !!s.data?.enabled && !!s.data.help_button && !pathname.startsWith('/knowledge-base');
  const list = useKbList({ route: pathname, status: 'published' }, on);
  const items = list.data?.items ?? [];
  if (!on || items.length === 0) return null;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="btn min-h-11 min-w-11 md:min-h-8 md:min-w-8" data-testid="screen-help" aria-label={t('kb.help_label')} title={t('kb.help_label')}><BookOpen size={16} aria-hidden /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="card z-50 w-72 max-w-[90vw] space-y-1 p-3 text-sm shadow-lg" data-testid="screen-help-panel">
          <p className="font-semibold">{t('kb.help_title')}</p>
          {items.map((a) => (
            <Popover.Close asChild key={a.id}><Link className="block rounded-md p-1 hover:bg-hover" data-testid={`screen-help-${a.slug}`} to={`/knowledge-base?article=${a.id}`}>{i18n.language.startsWith('ar') && a.title_ar ? a.title_ar : a.title_en}</Link></Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
