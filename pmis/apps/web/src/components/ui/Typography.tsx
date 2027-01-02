import type { HTMLAttributes } from 'react';

/** Adapted Carbon foundation: heading and text on the existing type scale and IBM Plex Sans Arabic font.
 *  `as` picks the semantic level independently of the visual size, so document outline and
 *  look never fight; Arabic line height stays the html[lang=ar] rule in index.css. */
type HeadingSize = 'xl' | 'lg' | 'md' | 'sm';
interface HeadingProps extends HTMLAttributes<HTMLHeadingElement> { as?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'; size?: HeadingSize }
export function Heading({ as: Tag = 'h2', size = 'lg', className = '', ...rest }: HeadingProps) {
  return <Tag data-size={size} className={['ui-heading', className].filter(Boolean).join(' ')} {...rest} />;
}
type TextSize = 'lg' | 'md' | 'sm' | 'xs';
type TextTone = 'default' | 'muted' | 'danger' | 'success';
interface TextProps extends HTMLAttributes<HTMLSpanElement> { as?: 'span' | 'p' | 'div'; size?: TextSize; tone?: TextTone; weight?: 'normal' | 'semibold' | 'bold' }
export function Text({ as: Tag = 'span', size = 'md', tone = 'default', weight = 'normal', className = '', ...rest }: TextProps) {
  return <Tag data-size={size} data-tone={tone} data-weight={weight} className={['ui-text', className].filter(Boolean).join(' ')} {...rest} />;
}
