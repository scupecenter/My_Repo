import { forwardRef, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Adapted Primer foundation: the one search field. A plain search input with a leading
 *  (inline-start, so RTL mirrors) search mark and an optional clear button. It reports
 *  typing exactly like the input it replaces; filtering stays with the caller, so the
 *  advanced collective filter and every existing search behaviour are untouched. */
export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onClear?: () => void;
  clearLabel?: string;
}
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput({ className = '', onClear, clearLabel, value, ...rest }, ref) {
  const { t } = useTranslation();
  const showClear = !!onClear && typeof value === 'string' && value.length > 0;
  return (
    <span className={['ui-search', className].filter(Boolean).join(' ')}>
      <Search aria-hidden="true" className="ui-search-icon" size={16} />
      <input ref={ref} type="search" value={value} className="input ui-search-input" {...rest} />
      {showClear && (
        <button type="button" className="ui-search-clear" aria-label={clearLabel ?? t('common.clear', { defaultValue: 'Clear' })} onClick={onClear}>
          <X aria-hidden="true" size={14} />
        </button>
      )}
    </span>
  );
});
