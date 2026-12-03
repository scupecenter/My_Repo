import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, FilePlus2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRegisterDefs } from '@/api/registers';
import { Button } from '@/components/ui';

/**
 * B3 (0.15.731): the New record menu of a site page. Each site-scoped register the caller may see opens a new record with the site carried in the URL
 * (`/registers/{key}?record=new&site=<id>&site_code=<code>`), so the form starts on this site and prefills its flagged columns from the site's latest
 * record; nothing is saved until the person submits.
 */
export function SiteNewRecord({ siteId, siteCode, testid = 'site-new-record' }: { siteId: string; siteCode: string; testid?: string }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const defs = (useRegisterDefs().data ?? []).filter((d) => d.site_scoped);
  if (!defs.length) return null;
  const q = `record=new&site=${encodeURIComponent(siteId)}&site_code=${encodeURIComponent(siteCode)}`;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button data-testid={testid}><FilePlus2 size={16} aria-hidden />{t('site.new_record')}<ChevronDown size={14} aria-hidden /></Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} className="card z-50 w-72 space-y-1 p-1" data-testid={`${testid}-menu`}>
          {defs.map((d) => (
            <Link key={d.register_key} to={`/registers/${d.register_key}?${q}`} data-testid={`${testid}-reg-${d.register_key}`} onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-start text-sm hover:bg-hover">
              {(i18n.language === 'ar' && d.name_ar) || d.name_en}
            </Link>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
