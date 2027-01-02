import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useCalendarReminderDays, useContractorRules } from '@/api/settings';
import { QueryFallback } from '@/components/States';

/**
 * The reminders that run today with their own settings, shown next to the Expiry sources so all of them are seen in one place (REN-1, screen only). Read-only: the values and
 * recipients are the ones the daily jobs already use (contractor rules 0061, calendar reminder days 0849); each row links to the screen where it is edited. Nothing is copied or moved.
 */
export function OtherReminders() {
  const { t } = useTranslation();
  const rules = useContractorRules(), cal = useCalendarReminderDays();
  if (!rules.data && !cal.data) return <QueryFallback queries={[rules, cal]} testid="other-reminders-loading" />;
  return (
    <section className="card space-y-2 p-4" data-testid="other-reminders">
      <div>
        <h2 className="font-bold">{t('otherReminders.title')}</h2>
        <p className="text-sm text-mute">{t('otherReminders.note')}</p>
      </div>
      <ul className="space-y-2">
        {rules.data && (
          <li className="rounded-md border border-line p-3 text-sm" data-testid="other-safety-cert">
            <b>{t('otherReminders.cert')}</b>
            <p className="text-mute">{t('otherReminders.cert_value', { days: rules.data.safety_cert_lead_days, roles: rules.data.recipient_roles.join(', ') || '-' })}</p>
            <NavLink to="/admin/settings/registers/contractors" className="btn mt-1 px-2 py-1 text-xs" data-testid="other-safety-cert-open">{t('otherReminders.open')}</NavLink>
          </li>
        )}
        {cal.data && (
          <li className="rounded-md border border-line p-3 text-sm" data-testid="other-calendar">
            <b>{t('otherReminders.cal')}</b>
            <p className="text-mute">{t('otherReminders.cal_value', { days: cal.data.reminder_days })}</p>
            <NavLink to="/admin/settings/sla/calendar" className="btn mt-1 px-2 py-1 text-xs" data-testid="other-calendar-open">{t('otherReminders.open')}</NavLink>
          </li>
        )}
      </ul>
    </section>
  );
}
