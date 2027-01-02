import * as HoverCard from '@radix-ui/react-hover-card';
import { useTranslation } from 'react-i18next';
import { useRegisterPresence } from '@/api/presence';
import { useUiPresence } from '@/api/presenceUi';
import { Avatar } from './Avatar';
import { relTime } from './RegisterViews';

/**
 * Who is working (0.15.1372, migration 1372; spec docs/plans/specs/who-is-working.md): the people editing a record of this register
 * right now, an avatar stack beside the register title. Hover or focus shows the record and since when (Away when idle); a click opens
 * that record (drawer or page, per the caller's open mode). Advisory only, never the caller, and only records the reader may already
 * open (the server applies the read right). The Settings switch ui.features presence.registers hides the whole stack.
 */
export function RegisterPresence({ registerKey, onOpen, fieldLabel }: { registerKey: string; onOpen: (recordId: string) => void; fieldLabel?: (code: string) => string }) {
  const { t, i18n } = useTranslation();
  const on = useUiPresence().registers;
  const editors = useRegisterPresence(registerKey, on).data ?? [];
  if (!on || !editors.length) return null;
  const shown = editors.slice(0, 5);
  return (
    <span className="flex items-center" data-testid="register-presence" aria-label={t('presence.who_working')}>
      {shown.map((e, i) => (
        <HoverCard.Root key={`${e.id}:${e.record_id}`} openDelay={150} closeDelay={100}>
          <HoverCard.Trigger asChild>
            <button
              type="button"
              data-testid={`presence-avatar-${e.id}`}
              aria-label={t('presence.open_record', { name: e.display_name, record: e.record_label })}
              className={`rounded-full ring-2 ring-card${i ? ' -ms-2' : ''}${e.away ? ' opacity-60' : ''}`}
              onClick={() => onOpen(e.record_id)}
            >
              <Avatar name={e.display_name} size="sm" lists />
            </button>
          </HoverCard.Trigger>
          <HoverCard.Portal>
            <HoverCard.Content sideOffset={6} className="card z-50 w-64 p-3 text-sm" data-testid={`presence-card-${e.id}`}>
              <div className="flex items-center gap-2 font-bold">
                <Avatar name={e.display_name} size="xs" lists />{e.display_name}
                {e.employee_id && <span className="mono text-xs text-mute">{e.employee_id}</span>}
                {e.away && <span className="chip bg-waitBg text-waitInk" data-testid={`presence-away-${e.id}`}>{t('presence.away')}</span>}
              </div>
              <div className="mt-1 flex justify-between gap-2" data-testid={`presence-card-record-${e.id}`}><span className="text-mute">{t('presence.field_record')}</span><span dir="auto" className="text-end">{e.record_label}</span></div>
              <div className="flex justify-between gap-2"><span className="text-mute">{t('presence.field_since')}</span><span dir="auto" className="text-end">{relTime(e.since, i18n.language)}</span></div>
              {e.field ? <div className="flex justify-between gap-2" data-testid={`presence-card-field-${e.id}`}><span className="text-mute">{t('presence.field_editing')}</span><span dir="auto" className="text-end">{fieldLabel ? fieldLabel(e.field) : e.field}</span></div> : null}
            </HoverCard.Content>
          </HoverCard.Portal>
        </HoverCard.Root>
      ))}
      {editors.length > shown.length && <span className="chip ms-1 bg-card2" data-testid="presence-more">+{editors.length - shown.length}</span>}
    </span>
  );
}
