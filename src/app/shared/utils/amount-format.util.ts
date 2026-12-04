/** Short amount in the viewer's language: 950 · 12 tys. · 4,5 mln (en: 12K, 4.5M). Non-numeric input gives "—", never "NaN". */
export function formatCompactAmount(value: unknown, locale: string): string {
  const amount = typeof value === 'string' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(amount);
}
