/**
 * Currency formatting & configuration helpers for LifeLens.
 */

export interface CurrencyOption {
  code: string;
  symbol: string;
  label: string;
  presets: number[];
}

export const SUPPORTED_CURRENCIES: CurrencyOption[] = [
  { code: 'INR', symbol: '₹', label: 'Indian Rupee (INR)', presets: [10000, 25000, 35000, 50000] },
  { code: 'USD', symbol: '$', label: 'US Dollar (USD)', presets: [1000, 2000, 3500, 5000] },
  { code: 'EUR', symbol: '€', label: 'Euro (EUR)', presets: [1000, 2000, 3000, 4500] },
  { code: 'GBP', symbol: '£', label: 'British Pound (GBP)', presets: [800, 1500, 2500, 4000] },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar (SGD)', presets: [1500, 2500, 4000, 6000] },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (AUD)', presets: [1500, 2500, 4000, 6000] },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (CAD)', presets: [1500, 2500, 4000, 6000] },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen (JPY)', presets: [100000, 200000, 300000, 500000] },
];

const SYMBOL_MAP: Record<string, string> = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((c) => [c.code, c.symbol])
);

export function getCurrencySymbol(currency?: string | null): string {
  const code = (currency || 'INR').trim().toUpperCase();
  return SYMBOL_MAP[code] ?? `${code} `;
}

export function formatCurrency(amount: number, currency?: string | null): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${getCurrencySymbol(currency)}${safe.toLocaleString()}`;
}
