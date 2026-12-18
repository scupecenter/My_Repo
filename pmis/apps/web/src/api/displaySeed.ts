/** The Display menu shape and seed (W8 item 4). Owned in the api layer, next to the table-display setting that serves it, so api never imports from lib; lib/tablePrefs re-exports these so every other import is unchanged. */
export type Density = 'comfortable' | 'normal' | 'compact';
export const DENSITIES: Density[] = ['compact', 'normal', 'comfortable'];
export const isDensity = (d: unknown): d is Density => d === 'comfortable' || d === 'normal' || d === 'compact';
/** W8 item 4: the Display menu of a site-data table (the density is the column prefs' own). */
/** Decision V6 (0.15.574): the card size of the board views, a personal Display option per screen. */
export type CardSize = 'sm' | 'md' | 'lg';
export const CARD_SIZES: readonly CardSize[] = ['sm', 'md', 'lg'];
export type DisplayOpts = { size: 'sm' | 'md' | 'lg'; align: 'start' | 'center' | 'end'; wrap: boolean; zebra: boolean; /** Item 9: the count and the status distribution bar on the header of every group of a grouped table */ groupbar: boolean; /** Decision V8 (0.15.573): the list-value colours of item 15 (#321) in this screen's cells; on by default */ colors: boolean; /** N-054: range copy, paste and fill-down on the Site Master grid */ rangeedit: boolean; /** Filter Only: one click isolates a single value in a filter value list (Settings > Display, default on) */ filteronly: boolean; /** V6: card size of the board (compact/comfortable/large), shown in the Layout panel while the board is on */ card: CardSize };
export type Display = DisplayOpts & { density: Density };
/** The look before W8, used until Settings > Display answers (and when it cannot be read). */
export const DISPLAY_SEED: Display = { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true, rangeedit: true, filteronly: true, colors: true, card: 'md' };
