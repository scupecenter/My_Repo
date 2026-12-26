import * as RadixSelect from '@radix-ui/react-select';
import {
  Fragment, forwardRef, isValidElement, useEffect, useRef, useState,
  type ChangeEvent, type CSSProperties, type FocusEvent, type KeyboardEvent,
  type MouseEvent, type ReactNode,
} from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { uiDir } from './dir';

/** DS-4: the one select, on Radix Select. Two caller shapes, one behaviour:
 *  `options` (value/label/disabled) or native `<option>`/`<optgroup>` children,
 *  exactly as a plain <select> takes them. `value`/`defaultValue` (string or
 *  number, an array with `multiple`) and an `onChange` whose `target.value`
 *  (and `target.selectedOptions` for `multiple`) is the chosen value keep the
 *  form contract of the native element it replaces; `name` submits the real
 *  value, the empty choice included, through a hidden input. Keyboard (arrows,
 *  Home/End, typeahead, Escape), focus and the listbox semantics come from
 *  Radix; `dir` mirrors the panel and chevron in Arabic RTL. The empty value
 *  is the placeholder choice and round-trips as '' to the caller.
 *  Choosing the already-chosen value again still reports it, so a saved
 *  view can be re-applied. `onBlur` fires when focus truly leaves the control, not when the panel
 *  opens and takes focus, so inline editors can commit on blur as before. */
interface SelectOption { value: string; label: ReactNode; disabled?: boolean; title?: string; dataAttrs?: Record<string, string | undefined> }
interface SelectProps {
  options?: SelectOption[];
  children?: ReactNode;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  /** Fires with the same synthetic event just before onChange, as the native input event precedes change. */
  onInput?: (e: ChangeEvent<HTMLSelectElement>) => void;
  onBlur?: (e: FocusEvent<HTMLSelectElement>) => void;
  onFocus?: (e: FocusEvent<HTMLSelectElement>) => void;
  onClick?: (e: MouseEvent<HTMLSelectElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLSelectElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  multiple?: boolean;
  /** Visible rows: the list height with `multiple`; a single select is a dropdown. */
  size?: number;
  id?: string;
  name?: string;
  className?: string;
  title?: string;
  style?: CSSProperties;
  dir?: 'ltr' | 'rtl' | 'auto';
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-required'?: boolean | 'true' | 'false';
  'data-testid'?: string;
  [key: `data-${string}`]: string | undefined;
}
const EMPTY = '__ui_select_empty__';
const toRadix = (v: string | undefined) => (v === '' ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? '' : v);

type SelectNode =
  | { kind: 'option'; option: SelectOption }
  | { kind: 'group'; label: ReactNode; options: SelectOption[] };

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return '';
}

function nodesFromChildren(children: ReactNode): SelectNode[] {
  const out: SelectNode[] = [];
  const walk = (node: ReactNode) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isValidElement(node)) return;
    const p = node.props as {
      value?: string | number; label?: ReactNode; disabled?: boolean; title?: string;
      children?: ReactNode; [key: string]: unknown;
    };
    if (node.type === Fragment) { walk(p.children); return; }
    if (node.type === 'option') {
      // A native option without a value submits its text.
      const dataAttrs = Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('data-'))) as Record<string, string | undefined>;
      out.push({ kind: 'option', option: { value: String(p.value ?? textOf(p.children)), label: p.children ?? p.value, disabled: p.disabled, title: p.title, dataAttrs } });
    } else if (node.type === 'optgroup') {
      const inner = nodesFromChildren(p.children);
      out.push({ kind: 'group', label: p.label, options: inner.flatMap((n) => (n.kind === 'option' ? [n.option] : n.options)) });
    }
  };
  walk(children);
  return out;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(props, ref) {
  const {
    options, children, value, defaultValue, onChange, onInput, onBlur, onFocus, onClick, onKeyDown,
    placeholder, disabled, required, multiple, size, id, name, className = '', title, style,
    dir, 'aria-label': ariaLabel, 'aria-describedby': describedBy,
    'aria-invalid': ariaInvalid, 'aria-required': ariaRequired, 'data-testid': testId,
    ...dataAttrs
  } = props;
  const nodes: SelectNode[] = options
    ? options.map((option) => ({ kind: 'option' as const, option }))
    : nodesFromChildren(children);
  const flat = nodes.flatMap((n) => (n.kind === 'option' ? [n.option] : n.options));
  const empty = flat.find((o) => o.value === '');

  const controlled = value !== undefined;
  const [internal, setInternal] = useState<string | string[]>(() => {
    if (multiple) return Array.isArray(defaultValue) ? [...defaultValue] : [];
    return defaultValue === undefined || Array.isArray(defaultValue) ? '' : String(defaultValue);
  });
  const current: string = controlled && !Array.isArray(value) ? String(value) : Array.isArray(internal) ? '' : internal;
  const selected: string[] = multiple
    ? (Array.isArray(value) ? [...value] : Array.isArray(internal) ? internal : [])
    : [current];

  const emit = (next: string, nextSelected: string[]) => {
    const target = {
      value: next, name: name ?? '',
      selectedOptions: nextSelected.map((v) => ({ value: v })),
    } as unknown as HTMLSelectElement;
    const event = {
      target, currentTarget: target,
      preventDefault: () => undefined, stopPropagation: () => undefined,
    } as ChangeEvent<HTMLSelectElement>;
    onInput?.(event);
    onChange?.(event);
  };
  const pick = (next: string) => {
    if (!controlled) setInternal(next);
    emit(next, [next]);
  };

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const setTrigger = (el: HTMLButtonElement | null) => {
    triggerRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as { current: HTMLButtonElement | null }).current = el;
  };
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const blurPending = useRef<FocusEvent<HTMLSelectElement> | null>(null);
  const handleBlur = (e: FocusEvent<HTMLButtonElement>) => {
    if (!onBlur) return;
    const pending = e as unknown as FocusEvent<HTMLSelectElement>;
    blurPending.current = pending;
    if (openRef.current) return;
    // Closing returns focus to the trigger within the same task; a blur
    // that is immediately followed by that refocus is not a real blur.
    queueMicrotask(() => {
      if (blurPending.current !== pending) return;
      blurPending.current = null;
      if (document.activeElement !== triggerRef.current) onBlur(pending);
    });
  };
  const handleFocus = (e: FocusEvent<HTMLButtonElement>) => {
    blurPending.current = null;
    onFocus?.(e as unknown as FocusEvent<HTMLSelectElement>);
  };
  const handleOpenChange = (nextOpen: boolean) => {
    openRef.current = nextOpen;
    setOpen(nextOpen);
    if (!nextOpen && blurPending.current && onBlur) {
      const pending = blurPending.current;
      // Focus returns to the trigger after a pick or Escape; only a focus
      // that landed elsewhere is a real blur for the caller.
      // Radix restores focus to the trigger on a following frame; check
      // after it, so a pick or Escape is not mistaken for leaving.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (blurPending.current === pending) { blurPending.current = null; if (document.activeElement !== triggerRef.current) onBlur(pending); }
      }));
    }
  };

  // The native change-event contract: a change event carrying a value on
  // the trigger (form tooling, tests) chooses it, exactly as on a <select>.
  // React's onChange does not cover <button>, so listen natively.
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    const el = triggerRef.current;
    if (!el || multiple) return;
    const onNativeChange = () => { if (!disabled) pickRef.current(el.value); };
    el.addEventListener('change', onNativeChange);
    return () => el.removeEventListener('change', onNativeChange);
  }, [disabled, multiple]);

  const hiddenInputs = name ? selected.map((v) => (
    <input key={v} type="hidden" name={name} value={v} />
  )) : null;
  const ariaReq = ariaRequired ?? (required || undefined);

  if (multiple) {
    const toggle = (v: string) => {
      if (disabled) return;
      const next = selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v];
      if (!controlled) setInternal(next);
      emit(v, next);
    };
    const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(e as unknown as KeyboardEvent<HTMLSelectElement>);
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'));
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const move = (to: number) => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, to))]?.focus(); };
      if (e.key === 'ArrowDown') move(at + 1);
      else if (e.key === 'ArrowUp') move(at - 1);
      else if (e.key === 'Home') move(0);
      else if (e.key === 'End') move(items.length - 1);
    };
    const firstEnabled = flat.find((x) => !x.disabled)?.value;
    const renderOption = (o: SelectOption) => {
      const on = selected.includes(o.value);
      return (
        <button key={o.value} type="button" role="option" aria-selected={on} data-value={o.value} title={o.title} {...o.dataAttrs}
          disabled={disabled || o.disabled} tabIndex={on || o.value === firstEnabled ? 0 : -1}
          className="ui-select-item ui-select-multiple-item" onClick={() => toggle(o.value)}>
          <span>{o.label}</span>
          {on && <Check aria-hidden="true" size={14} className="ui-select-check" />}
        </button>
      );
    };
    return (
      <>
        <div role="listbox" tabIndex={disabled ? -1 : 0} aria-multiselectable="true" id={id} data-testid={testId} {...dataAttrs}
          aria-label={ariaLabel} aria-describedby={describedBy} aria-invalid={ariaInvalid}
          aria-required={ariaReq} aria-disabled={disabled || undefined} title={title} dir={dir}
          className={['input ui-select ui-select-multiple', className].filter(Boolean).join(' ')}
          style={{ maxBlockSize: `calc(var(--ui-control-h) * ${size ?? 4})`, ...style }}
          onBlur={onBlur as never} onFocus={onFocus as never}
          onClick={onClick as never} onKeyDown={onListKey}>
          {nodes.map((n, i) => (n.kind === 'option' ? renderOption(n.option) : (
            <div key={i} role="group" aria-label={typeof n.label === 'string' ? n.label : undefined}>
              <div className="ui-select-group-label" aria-hidden="true">{n.label}</div>
              {n.options.map(renderOption)}
            </div>
          )))}
        </div>
        {hiddenInputs}
      </>
    );
  }

  const renderItem = (o: SelectOption) => (
    <RadixSelect.Item key={o.value} value={toRadix(o.value) as string} disabled={o.disabled}
      data-value={o.value} title={o.title} {...o.dataAttrs} className="ui-select-item"
      onPointerUp={() => { if (o.value === current) emit(o.value, [o.value]); }}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && o.value === current) emit(o.value, [o.value]); }}>
      <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
      <RadixSelect.ItemIndicator className="ui-select-check"><Check aria-hidden="true" size={14} /></RadixSelect.ItemIndicator>
    </RadixSelect.Item>
  );

  return (
    <>
      <RadixSelect.Root dir={dir === 'ltr' || dir === 'rtl' ? dir : uiDir()} open={open} onOpenChange={handleOpenChange}
        value={toRadix(current)} onValueChange={(v) => pick(fromRadix(v))} disabled={disabled}>
        <RadixSelect.Trigger ref={setTrigger} id={id} data-testid={testId} {...dataAttrs}
          aria-label={ariaLabel} aria-describedby={describedBy} aria-invalid={ariaInvalid}
          aria-required={ariaReq} title={title} style={style} dir={dir} value={current} data-value={current}
          className={['input ui-select ui-select-trigger', className].filter(Boolean).join(' ')}
          onBlur={handleBlur}
          onFocus={handleFocus}
          onClick={onClick as never}
          onKeyDown={onKeyDown as never}>
          <RadixSelect.Value placeholder={placeholder ?? (typeof empty?.label === 'string' ? empty.label : undefined)} />
          <RadixSelect.Icon asChild><ChevronDown aria-hidden="true" size={16} className="ui-select-chevron" /></RadixSelect.Icon>
        </RadixSelect.Trigger>
        <RadixSelect.Portal>
          <RadixSelect.Content position="popper" sideOffset={4} collisionPadding={8} className="ui-select-content pop"
            onEscapeKeyDown={(e) => e.stopPropagation()}>
            <RadixSelect.Viewport className="ui-select-viewport">
              {nodes.map((n, i) => (n.kind === 'option' ? renderItem(n.option) : (
                <RadixSelect.Group key={i}>
                  <RadixSelect.Label className="ui-select-group-label">{n.label}</RadixSelect.Label>
                  {n.options.map(renderItem)}
                </RadixSelect.Group>
              )))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
      {hiddenInputs}
    </>
  );
});
