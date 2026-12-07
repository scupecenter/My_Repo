// All colours come from design/tokens.css variables (light + [data-theme=dark]).
const v = (n) => `var(--${n})`;
const STATES = ['done', 'progress', 'late', 'locked', 'na', 'planned'];
const stateColors = Object.fromEntries(STATES.flatMap((s) => ['fg', 'bg', 'border'].map((k) => [`state-${s}-${k}`, v(`state-${s}-${k}`)])));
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
      // N-015: Cairo ships 400 and 700 only. font-medium and font-semibold therefore name the weights the browser really draws (the nearest face), so no weight is faked and no 500/600 file is loaded.
      fontWeight: { medium: '400', semibold: '700' },
      borderRadius: { DEFAULT: v('radius-3'), md: v('radius-4'), lg: v('radius-6') },
      // N-013: the 14 stacking layers, by name (z-cell ... z-top); a new layer is added here, not typed as a number in a component
      zIndex: { 'cell': '3', 'cell-top': '5', 'sticky': '10', 'sticky-hi': '20', 'dropdown': '30', 'overlay-lo': '40', 'overlay': '50', 'overlay-hi': '55', 'popover': '60', 'dialog': '70', 'dialog-hi': '75', 'toast': '80', 'tour': '90', 'top': '100' },
      boxShadow: { sm: v('shadow-sm'), md: v('shadow-md'), lg: v('shadow-lg') },
    },
  },
};
