import { useTranslation } from 'react-i18next';
import { useSite } from '@/api/sites';
import type { UserPickerItem } from '@/api/types';
import type { TripReason } from '@/api/fleet';

/**
 * The printable assignment-letter template (0.15.803, migration 0824). The same print pattern as the site sheet
 * (item 13): the sheet renders inside the page hidden, the print rules in styles/index.css show only it, and the action calls window.print().
 * No new endpoint: the sheet reads the site the page already knows and the trip data entered in the section. Since 12431 the
 * assignment lives in the system (PMO chooses the executor, the executor drafts, PMO issues/uploads and closes); this sheet is a
 * print-only copy of that issued record, never a parallel paper path. Every label comes from the i18n tables, English and Arabic.
 */
export function TripLetterSheet({ siteId, engineers, from, to, reason, draftText, issuedAt, stampText }: {
  siteId: string;
  engineers: UserPickerItem[];
  from: string;
  to: string;
  reason: TripReason;
  draftText?: string | null;
  issuedAt?: string | null;
  stampText?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const site = useSite(siteId);
  const s = site.data;
  const names = engineers.map((e) => e.display_name).join(ar ? '، ' : ', ');
  const row = (label: string, value: string | null | undefined, testid: string) => (
    <div className="trip-letter-row" key={testid}>
      <dt>{label}</dt>
      <dd data-testid={testid}>{value || '—'}</dd>
    </div>
  );
  const hand = (label: string, testid: string) => (
    <div className="trip-letter-row" key={testid}>
      <dt>{label}</dt>
      <dd className="trip-letter-fill" data-testid={testid}>&nbsp;</dd>
    </div>
  );
  return (
    <div data-letter-sheet="1" data-testid="trip-letter" className="trip-letter hidden print:block">
      <h1 data-testid="trip-letter-title">{t('tripLetter.title')}</h1>
      <dl>
        {row(t('tripLetter.site'), s ? `${s.site_code} — ${(ar && s.name_ar) || s.name}` : null, 'trip-letter-site')}
        {row(t('tripLetter.engineers'), names, 'trip-letter-engineers')}
        {row(t('tripLetter.from'), from, 'trip-letter-from')}
        {row(t('tripLetter.to'), to, 'trip-letter-to')}
        {row(t('tripLetter.reason'), t(`trip.reason_${reason}`), 'trip-letter-reason')}
      </dl>
      <p className="trip-letter-body" data-testid="trip-letter-body">{draftText || t('tripLetter.body')}</p>
      <dl>
        {hand(t('tripLetter.company'), 'trip-letter-company')}
        {hand(t('tripLetter.supervisor'), 'trip-letter-supervisor')}
        {issuedAt
          ? row(t('tripLetter.issue_date'), issuedAt, 'trip-letter-date')
          : hand(t('tripLetter.issue_date'), 'trip-letter-date')}
        {stampText
          ? row(t('tripLetter.stamp'), stampText, 'trip-letter-stamp')
          : hand(t('tripLetter.signature'), 'trip-letter-signature')}
      </dl>
      <p className="trip-letter-footer" data-testid="trip-letter-footer">{t('tripLetter.footer')}</p>
    </div>
  );
}
