import { describe, expect, it } from 'vitest';
import {
  buildGoogleMeetEvent, googleMeetCalendarPath, googleMeetMissing,
  googleMeetSendUpdates, googleMeetTokenBody, parseGoogleMeetEvent,
} from '../src/integrations/google-meet';

/** Google Meet (PLAN14-11): real conference creation shape, no manual link. */
const config = { client_id: 'cid', calendar_id: 'primary', timezone: 'Africa/Tripoli' };
const env = { client_secret: 's3cret', refresh_token: 'refresh' };
const meeting = {
  id: '11111111-1111-4111-8111-111111111111', title: 'Site review', body: 'agenda',
  starts_at: '2026-12-20T10:00:00Z', ends_at: '2026-12-20T11:00:00Z', location: null,
};

describe('google meet activation', () => {
  it('names every missing activation field and is empty when complete', () => {
    expect(googleMeetMissing({}, {})).toEqual(['client_id', 'calendar_id', 'client_secret', 'refresh_token']);
    expect(googleMeetMissing(config, env)).toEqual([]);
  });

  it('builds a hangoutsMeet conference request deduped by the Connect meeting id', () => {
    const ev = buildGoogleMeetEvent(config, meeting, [
      { email: 'org@example.com', role: 'organizer' },
      { email: 'a@example.com', role: 'required' },
      { email: 'b@example.com', role: 'optional' },
      { email: 'not-an-email', role: 'required' },
    ]) as Record<string, any>;
    expect(ev.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(ev.conferenceData.createRequest.requestId).toBe(meeting.id);
    expect(ev.attendees).toEqual([
      { email: 'a@example.com', optional: false },
      { email: 'b@example.com', optional: true },
    ]);
    expect(ev.start.timeZone).toBe('Africa/Tripoli');
  });

  it('accepts only a real Meet link from Google and fails clearly otherwise', () => {
    expect(parseGoogleMeetEvent({
      id: 'ev1', hangoutLink: 'https://meet.google.com/abc-defg-hij',
      conferenceData: { conferenceId: 'abc-defg-hij' },
    })).toEqual({ event_id: 'ev1', meet_code: 'abc-defg-hij', join_url: 'https://meet.google.com/abc-defg-hij' });
    expect(parseGoogleMeetEvent({ id: 'ev2' })).toBeNull();
    expect(parseGoogleMeetEvent({ id: 'ev3', hangoutLink: 'https://example.com/manual' })).toBeNull();
  });

  it('pins fixed Google hosts and encodes calendar/event ids', () => {
    expect(googleMeetCalendarPath({ calendar_id: 'a@b' })).toBe(
      'https://www.googleapis.com/calendar/v3/calendars/a%40b/events');
    expect(googleMeetCalendarPath(config, 'ev/1')).toContain('/events/ev%2F1');
    expect(googleMeetTokenBody(config, env)).toContain('grant_type=refresh_token');
    expect(googleMeetSendUpdates({})).toBe('all');
    expect(googleMeetSendUpdates({ send_updates: 'none' })).toBe('none');
  });
});
