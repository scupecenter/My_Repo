import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export interface MyDayMeeting {
  id: string;
  title: string;
  /** The start time when the meeting carries one; null for a date-only meeting. */
  start_at: string | null;
  site_code: string;
  /** The register record page of the meeting. */
  link: string;
  /** True while the meeting is happening (start .. start + 1 hour). */
  now: boolean;
}

export interface MyDayMeetings {
  /** False when the meetings register is not defined; the box is then hidden, never an error. */
  available: boolean;
  source: string | null;
  timezone: string;
  today: string;
  items: MyDayMeeting[];
  total: number;
  /** Meetings today beyond the shown limit. */
  more: number;
}

/** C5-13 (0.15.10560): today's meetings for the seventh My Day box, from the meetings register. */
export const useMyDayMeetings = (enabled = true) =>
  useQuery({ queryKey: ['my-day-meetings'], enabled, staleTime: 30_000, retry: false, queryFn: () => api.get<MyDayMeetings>('/me/day/meetings') });
