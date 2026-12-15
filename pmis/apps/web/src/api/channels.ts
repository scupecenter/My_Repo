/**
 * N-063 messenger channels: one owner in ./outbound (jscpd wave 3); this
 * module only re-exports it under the channels name.
 */
export { useOutboundChannels } from './outbound';
export type { OutboundChannels as OutboundChannelsOverview } from './outbound';
