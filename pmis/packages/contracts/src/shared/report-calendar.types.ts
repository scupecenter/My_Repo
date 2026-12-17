/**
 * Calendar settings shape shared by the API rules and the web client
 * (one owner, jscpd wave 3). Pure types only: no validation or framework
 * imports, so the web typecheck never pulls the rules module in.
 */
export interface CalendarSettings {
  calendar_enabled: boolean;
  subscriptions_enabled: boolean;
  max_subscriptions_per_user: number;
  conflict_threshold: number;
  weekend_days: number[];
  digest_enabled: boolean;
  default_send_time: number;
  allowed_formats: string[];
  allowed_channels: string[];
  holidays: string[];
  holiday_policy: 'flag' | 'skip' | 'next_working_day';
  missed_alert_hours: number;
  schedule_version_mode: 'follow' | 'pin';
}
