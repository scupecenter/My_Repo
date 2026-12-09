import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum } from '@/lib/dashFormat';
import { COUNTED, countUpAllowed, easeOut, tweenMs, userActionActive } from '@/lib/countUp';

interface Anim { v: number | null; raf: number; prev: number | null }

/**
 * One figure that counts up from 0 when it first shows (once per page load per `k`) and steps up or down to a new value when the user caused the change
 * (a delete, an add, an approval or a filter: see markUserAction). A change by background polling jumps straight to the new value. Money (`money`) counts up
 * on open only. The last frame is always the real value; screen readers get the final value only. Reduced motion, the Settings switch off, or a missing value:
 * no movement. `fmt` is the one number format of the screen (the dashboard passes fmtNum so the digit setting applies).
 */
export function AnimatedNumber({ value, fmt, decimals = 0, k, money = false, open = true, className, testid, title }: {
  value: number | null | undefined;
  fmt?: (n: number) => string;
  decimals?: number;
  k?: string;
  money?: boolean;
  /** false: no count-up on open (a badge): only a change the user caused moves it. */
  open?: boolean;
  className?: string;
  testid?: string;
  title?: string;
}) {
  const f = fmt ?? ((n: number) => String(n));
  const ok = value !== null && value !== undefined && Number.isFinite(value);
  const [a] = useState<Anim>(() => ({ v: open && ok && value !== 0 && countUpAllowed() && !(k && COUNTED.has(k)) ? 0 : null, raf: 0, prev: null }));
  const [, setTick] = useState(0);
  /* The tween state lives in one object kept out of render on purpose (a frame must not re-create it): the effect owns every write to it. */
  /* eslint-disable react-hooks/immutability */
  useEffect(() => {
    if (value === null || value === undefined || !Number.isFinite(value)) return;
    const first = a.prev === null;
    const from = first ? 0 : (a.v ?? a.prev ?? value);
    const go = countUpAllowed() && value !== from && (first ? open && !(k && COUNTED.has(k)) && value !== 0 : !money && userActionActive());
    a.prev = value;
    if (first && k) COUNTED.add(k);
    cancelAnimationFrame(a.raf);
    if (!go) {
      if (a.v !== null) { a.v = null; a.raf = requestAnimationFrame(() => setTick((n) => n + 1)); }
      return () => cancelAnimationFrame(a.raf);
    }
    const t0 = performance.now();
    const dur = tweenMs(from, value, first);
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      a.v = p < 1 ? from + (value - from) * easeOut(p) : null;
      setTick((n) => n + 1);
      if (p < 1) a.raf = requestAnimationFrame(step);
    };
    a.raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(a.raf);
  }, [value, a, k, money, open]);
  /* eslint-enable react-hooks/immutability */
  if (!ok) return <span className={className} data-testid={testid} title={title}>–</span>;
  const r = (n: number) => { const m = Math.pow(10, decimals); return Math.round(n * m) / m; };
  const moving = a.v !== null;
  const shown = r(moving ? (a.v as number) : (value as number));
  return (
    <span className={className} data-testid={testid} title={title}>
      <span aria-hidden={moving ? true : undefined}>{f(shown)}</span>
      {moving && <span className="sr-only">{f(r(value as number))}</span>}
    </span>
  );
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const NUM_RE = /[0-9٠-٩][0-9٠-٩,٬.٫]*/;
const toLatin = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[٬,]/g, '').replace(/٫/g, '.');

/**
 * A figure that is already formatted text ("1,234", "45.5%", "٣٬٢١٠", "+3", "12 of 40"): the first number in it counts, the words around it stay. The digit
 * style (Western or Arabic-Indic), the grouping and the decimals of the text are kept, so the screen's own number format still decides how it looks. Text
 * with no number (a dash, "n/a") is shown as it is.
 */
export function AnimatedText({ text, k, money, open, className, testid, title }: { text: string; k?: string; money?: boolean; open?: boolean; className?: string; testid?: string; title?: string }) {
  const m = NUM_RE.exec(text);
  if (!m) return <span className={className} data-testid={testid} title={title}>{text}</span>;
  const raw = m[0].replace(/[.٫,٬]+$/, '');
  const arabic = /[٠-٩]/.test(raw);
  const grouped = /[,٬]/.test(raw);
  const dot = toLatin(raw);
  const value = Number(dot);
  if (!Number.isFinite(value)) return <span className={className} data-testid={testid} title={title}>{text}</span>;
  const decimals = dot.includes('.') ? dot.split('.')[1]!.length : 0;
  const pre = text.slice(0, m.index);
  const post = text.slice(m.index + raw.length);
  const nf = new Intl.NumberFormat(arabic ? 'ar-LY-u-nu-arab' : 'en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
  return (
    <span className={className} data-testid={testid} title={title}>
      {pre}<AnimatedNumber value={value} decimals={decimals} k={k} money={money} open={open} fmt={(n) => nf.format(n)} />{post}
    </span>
  );
}

const MARK = '\u0001';
/**
 * A translated message whose numbers count (a count line, a chip). The numbers in `values` become animated figures inside the translated sentence, in whatever
 * order the language puts them; the other values stay text. `<b>..</b> in the message is kept as bold (`boldTestid` names it).
 */
export function AnimatedMsg({ i18nKey, values, k, money, boldTestid }: { i18nKey: string; values: Record<string, string | number>; k: string; money?: boolean; boldTestid?: string }) {
  const { t } = useTranslation();
  const nums: number[] = [];
  const marked: Record<string, string | number> = {};
  let countAt = -1;
  for (const [name, v] of Object.entries(values)) {
    if (name === 'count' && typeof v === 'number' && Number.isFinite(v)) { marked[name] = v; countAt = nums.length; nums.push(v); }   // `count` stays a real number: the language picks its plural form from it
    else if (typeof v === 'number' && Number.isFinite(v)) { marked[name] = `${MARK}${nums.length}${MARK}`; nums.push(v); } else marked[name] = v;
  }
  let text = t(i18nKey, { ...marked, interpolation: { escapeValue: false } }) as string;
  if (countAt >= 0) text = text.replace(String(nums[countAt]), `${MARK}${countAt}${MARK}`);
  const out: ReactNode[] = [];
  const piece = (s: string, n: number): ReactNode[] => s.split(new RegExp(`${MARK}(\\d+)${MARK}`)).map((part, i) => (i % 2 === 1
    ? <AnimatedNumber key={`${n}-${i}`} value={nums[Number(part)]} k={`${k}:${part}`} money={money} />
    : <span key={`${n}-${i}`}>{part}</span>));
  text.split(/(<b>.*?<\/b>)/).forEach((seg, n) => {
    const b = /^<b>(.*)<\/b>$/.exec(seg);
    if (b) out.push(<b key={n} className="text-ink" data-testid={boldTestid}>{piece(b[1]!, n)}</b>);
    else out.push(...piece(seg, n));
  });
  return <>{out}</>;
}

/**
 * A headline figure on a dashboard card: a number goes through fmtNum (the digit and grouping setting), a text keeps its own format, both count up.
 * Anything else (a node, a dash, nothing) shows as it is.
 */
export function Fig({ v, k, money }: { v: ReactNode; k?: string; money?: boolean }) {
  if (typeof v === 'number') return <AnimatedText text={fmtNum(v)} k={k} money={money} />;
  if (typeof v === 'string') return <AnimatedText text={v} k={k} money={money} />;
  return <>{v}</>;
}
