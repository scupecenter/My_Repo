/** Adapted Primer foundation: a loading spinner. With `label` it is announced once as a
 *  status; without one it is decorative and the surrounding region must announce loading.
 *  Reduced-motion users get a slow pulse instead of rotation (index.css). */
export interface SpinnerProps { label?: string; size?: 'sm' | 'md' | 'lg'; className?: string }
export function Spinner({ label, size = 'md', className = '' }: SpinnerProps) {
  return (
    <span role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      data-size={size} className={['ui-spinner', className].filter(Boolean).join(' ')} />
  );
}
