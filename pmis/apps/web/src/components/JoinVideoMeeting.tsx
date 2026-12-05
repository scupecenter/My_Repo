import { Video } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMeetingVideoLink } from '@/api/videoLink';

/** AH-52 (migration 8031): the video link of a meeting record. Shows nothing while the setting is off. The link opens in a new tab. */
export function JoinVideoMeeting({ recordId }: { recordId: string }) {
  const { t } = useTranslation();
  const q = useMeetingVideoLink(recordId);
  if (!q.data || !/^https:\/\//i.test(q.data)) return null;
  return (
    <a className="btn" href={q.data} target="_blank" rel="noopener noreferrer" data-testid="meeting-join-video"><Video size={16} />{t('videoLink.join')}</a>
  );
}
