// All colours come from design/tokens.css variables (light + [data-theme=dark]).
const v = (n) => `var(--${n})`;
const STATES = ['done', 'progress', 'late', 'locked', 'na', 'planned'];
const stateColors = Object.fromEntries(STATES.flatMap((s) => ['fg', 'bg', 'border'].map((k) => [`state-${s}-${k}`, v(`state-${s}-${k}`)])));
// R2-1: every Tailwind text size is its usual rem size times --fs (1 at the standard; the Text size choice sets it in styles/appearance.css), so the Text size
// setting reaches all text and the Density setting (the root font size) still scales it too.
const SIZES = { '3xs': [0.625, 1], '2xs': [0.6875, 1], xs: [0.75, 1], sm: [0.875, 1.25], base: [1, 1.5], lg: [1.125, 1.75], xl: [1.25, 1.75], '2xl': [1.5, 2], '3xl': [1.875, 2.25], '4xl': [2.25, 2.5], '5xl': [3, 1], '6xl': [3.75, 1], '7xl': [4.5, 1], '8xl': [6, 1], '9xl': [8, 1] };
const fontSize = Object.fromEntries(Object.entries(SIZES).map(([k, [s, l]]) => [k, [`calc(${s}rem * var(--fs, 1))`, { lineHeight: l === 1 && s >= 3 ? '1' : `${l}rem` }]]));
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'), card: v('card'), card2: v('card2'), hover: v('hover'), ink: v('ink'), mute: v('mute'), faint: v('faint'),
        line: v('line'), line2: v('line2'), side: v('side'), sideOn: v('sideOn'), sideMark: v('sideMark'), sideActive: v('sideActive'),
        accent: v('accent'), accentHover: v('accentHover'), accentInk: v('accentInk'), accentSoft: v('accentSoft'), accentText: v('accentText'), link: v('link'),
        done: v('done'), doneBg: v('doneBg'), doneInk: v('doneInk'),
        open: v('open'), openBg: v('openBg'), openInk: v('openInk'),
        wait: v('wait'), waitBg: v('waitBg'), waitInk: v('waitInk'),
        late: v('late'), lateBg: v('lateBg'), lateInk: v('lateInk'), lateOn: v('lateOn'),
        ...stateColors,
        lock: v('lock'), lockBg: v('lockBg'), lockInk: v('lockInk'), scrim: v('scrim'),
      },
      fontFamily: { sans: v('font') },
      fontSize,
      // N-015: Cairo ships 400 and 700 only. font-medium and font-semibold therefore name the weights the browser really draws (the nearest face), so no weight is faked and no 500/600 file is loaded.
      fontWeight: { medium: '400', semibold: '700' },
      borderRadius: { DEFAULT: v('radius-3'), md: v('radius-4'), lg: v('radius-6') },
      boxShadow: { sm: v('shadow-sm'), md: v('shadow-md'), lg: v('shadow-lg') },
    },
  },
};
