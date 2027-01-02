/** N-008: the real count in a menu badge, capped only at 999 (the label of the badge always carries the exact number). */
export const badgeCount = (n: number): string => (n > 999 ? '999+' : String(n));
