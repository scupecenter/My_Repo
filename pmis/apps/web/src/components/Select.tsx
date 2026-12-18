import { forwardRef, type ComponentPropsWithoutRef } from 'react';

/**
 * E3: the one choice control. Every list choice on every screen is drawn by this component (the lint rule forbids a raw select element elsewhere),
 * so a change of look, keyboard behaviour or accessibility is made here once. It takes every prop of a select element and draws the same element.
 */
export const Select = forwardRef<HTMLSelectElement, ComponentPropsWithoutRef<'select'>>(function Select(props, ref) {
  // eslint-disable-next-line no-restricted-syntax -- the one place a select element is drawn
  return <select ref={ref} {...props} />;
});
