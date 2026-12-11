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
        // DS-11 (S2-1): info tone + strong line for the shared settings components.
        info: v('info'), infoBg: v('infoBg'), infoInk: v('infoInk'), 'line-strong': v('line-strong'),
      },
      fontFamily: { sans: v('font') },
      // N-015: Cairo ships 400 and 700 only. font-medium and font-semibold therefore name the weights the browser really draws (the nearest face), so no weight is faked and no 500/600 file is loaded.
      fontWeight: { medium: '400', semibold: '700' },
      borderRadius: { DEFAULT: v('radius-3'), md: v('radius-4'), lg: v('radius-6') },
      boxShadow: { sm: v('shadow-sm'), md: v('shadow-md'), lg: v('shadow-lg') },
    },
  },
};
