import type { GoogleStatus, GoogleUsage } from '@/api/mapsGoogle';
import { GOOGLE_OFF } from '@/api/mapsGoogle';

/** MSW state of the Google Maps provider (MAPS-GOOGLE-PROVIDER): off by default, a test switches it on. */
export const googleMock: { status: GoogleStatus; usage: GoogleUsage; calls: string[] } = {
  status: { ...GOOGLE_OFF },
  usage: { month: '2026-12', key_configured: false, tier: 'free', since: 'server_start', usage: {
    geocoding: { used: 0, cap: 10000, alert: false, reached: false }, places: { used: 0, cap: 10000, alert: false, reached: false },
    routes: { used: 0, cap: 10000, alert: false, reached: false }, tiles: { used: 0, cap: 100000, alert: false, reached: false } } },
  calls: [],
};
export const googleMockOn = (over: Partial<GoogleStatus['features']> = {}) => {
  googleMock.status = { ...GOOGLE_OFF, available: true, enabled: true, key_configured: true, features: { geocoding: true, places: true, routing: true, road_tiles: true, satellite: true, street_view: true, click_pin: true, ...over } };
  googleMock.usage = { ...googleMock.usage, key_configured: true };
};
export const googleMockOff = () => { googleMock.status = { ...GOOGLE_OFF }; googleMock.usage = { ...googleMock.usage, key_configured: false }; googleMock.calls = []; };
