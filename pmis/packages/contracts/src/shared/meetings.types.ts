/**
 * Site-meeting shapes shared by the API service and the web client (one
 * owner, jscpd wave 3). Pure types only: no framework or database
 * imports, so the web typecheck never pulls the service in.
 */
/** 2121: one row of the site-level meetings list (the Site page section). `mine` = the caller organizes or attends it. */
export interface SiteMeetingSummary { id: string; title: string; starts_at: string; ends_at: string; status: string; has_minutes: boolean; minutes_at: string | null; mine: boolean }

/** 2121: the site-level minutes read: the meeting header and the minutes, no participants or decisions (those stay participant-only). */
export interface SiteMeetingView { id: string; title: string; body: string; site_id: string | null; starts_at: string; ends_at: string; status: string; minutes: string | null; minutes_at: string | null; minutes_by: { id: string; name: string } | null }
