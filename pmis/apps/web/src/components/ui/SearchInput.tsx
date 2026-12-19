import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { perfSettings } from '@/lib/perf';

/** Adapted Carbon foundation: the one search field. A plain search input with a leading
 *  (inline-start, so RTL mirrors) search mark and an optional clear button. It reports
 *  typing exactly like the input it replaces; filtering stays with the caller, so the
 *  advanced collective filter and every existing search behaviour are untouched.
 *  With `onSearch`, the typed text is echoed at once but the search itself is debounced
 *  (the performance setting `searchDebounceMs` unless `debounceMs` says otherwise): a fast
 *  typist fires one search, not one per keystroke, and a pending search is cancelled when
 *  typing continues, when the field is cleared, or when it unmounts. Enter and blur flush. */
interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onClear?: () => void;
  clearLabel?: string;
  /** Debounced search report; `onChange` still fires per keystroke. */
  onSearch?: (value: string) => void;
  debounceMs?: number;
}
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput({ className = '', onClear, clearLabel, onSearch, debounceMs, value, onChange, onKeyDown, onBlur, ...rest }, ref) {
  const { t } = useTranslation();
  const [echo, setEcho] = useState(typeof value === 'string' ? value : '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emitted = useRef(typeof value === 'string' ? value : '');
  const wait = debounceMs ?? perfSettings().searchDebounceMs;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // A value set from outside (a cleared filter, a saved view) replaces the echo.
  useEffect(() => {
    if (typeof value === 'string' && value !== emitted.current) { emitted.current = value; setEcho(value); }
  }, [value]);
  const flush = (v: string) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (onSearch && v !== emitted.current) { emitted.current = v; onSearch(v); }
  };
  const shown = onSearch ? echo : value;
  const showClear = !!onClear && typeof shown === 'string' && shown.length > 0;
  return (
    <span className={['ui-search', className].filter(Boolean).join(' ')}>
      <Search aria-hidden="true" className="ui-search-icon" size={16} />
      <input ref={ref} type="search" value={shown} className="input ui-search-input" {...rest}
        onChange={(e) => {
          onChange?.(e);
          if (!onSearch) return;
          const v = e.target.value;
          setEcho(v);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => flush(v), wait);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') flush(echo); onKeyDown?.(e); }}
        onBlur={(e) => { flush(echo); onBlur?.(e); }} />
      {showClear && (
        <button type="button" className="ui-search-clear" aria-label={clearLabel ?? t('common.clear', { defaultValue: 'Clear' })}
          onClick={() => { setEcho(''); flush(''); onClear?.(); }}>
          <X aria-hidden="true" size={14} />
        </button>
      )}
    </span>
  );
});
