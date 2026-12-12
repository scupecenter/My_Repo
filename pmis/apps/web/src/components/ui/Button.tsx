import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * S2-1 — the shared button. It wraps the existing .btn system (index.css:
 * .btn, .btn-primary, .btn-danger) and adds no second button system.
 * No new colours: primary is the petrol accent, danger is the late tone,
 * exactly as the existing classes already define them.
 */
export type ButtonVariant = 'default' | 'primary' | 'danger' | 'ghost';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default: 'btn',
  primary: 'btn btn-primary',
  danger: 'btn btn-danger',
  ghost: 'btn border-transparent bg-transparent',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: ReactNode;
  testid?: string;
}

export function Button({ variant = 'default', children, testid, type, ...rest }: ButtonProps) {
  return (
    <button type={type ?? 'button'} data-testid={testid ?? 'ui-button'} className={VARIANT_CLASS[variant]} {...rest}>
      {children}
    </button>
  );
}
