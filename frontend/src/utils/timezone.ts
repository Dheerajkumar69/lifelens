/**
 * Timezone detection & curated IANA timezone list for registration,
 * onboarding, and settings.
 */

export interface TimezoneOption {
  id: string;
  label: string;
  offset: string;
}

export const COMMON_TIMEZONES: TimezoneOption[] = [
  { id: 'Asia/Kolkata', label: 'India Standard Time (Kolkata)', offset: 'UTC+05:30' },
  { id: 'America/New_York', label: 'Eastern Time (New York)', offset: 'UTC-05:00' },
  { id: 'America/Chicago', label: 'Central Time (Chicago)', offset: 'UTC-06:00' },
  { id: 'America/Denver', label: 'Mountain Time (Denver)', offset: 'UTC-07:00' },
  { id: 'America/Los_Angeles', label: 'Pacific Time (Los Angeles)', offset: 'UTC-08:00' },
  { id: 'Europe/London', label: 'GMT / British Time (London)', offset: 'UTC+00:00' },
  { id: 'Europe/Berlin', label: 'Central European (Berlin)', offset: 'UTC+01:00' },
  { id: 'Europe/Paris', label: 'Central European (Paris)', offset: 'UTC+01:00' },
  { id: 'Asia/Dubai', label: 'Gulf Standard Time (Dubai)', offset: 'UTC+04:00' },
  { id: 'Asia/Singapore', label: 'Singapore Time (Singapore)', offset: 'UTC+08:00' },
  { id: 'Asia/Tokyo', label: 'Japan Standard Time (Tokyo)', offset: 'UTC+09:00' },
  { id: 'Australia/Sydney', label: 'Australian Eastern (Sydney)', offset: 'UTC+10:00' },
  { id: 'Pacific/Auckland', label: 'New Zealand (Auckland)', offset: 'UTC+12:00' },
  { id: 'UTC', label: 'Coordinated Universal Time (UTC)', offset: 'UTC+00:00' },
];

export function detectDeviceTimezone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && typeof resolved === 'string' && resolved.trim().length > 0) {
      return resolved.trim();
    }
  } catch {
    // Fallback below
  }
  return 'UTC';
}

export function getTimezoneListWithDetected(detected?: string): TimezoneOption[] {
  const tz = (detected || detectDeviceTimezone()).trim();
  const exists = COMMON_TIMEZONES.some((t) => t.id === tz);
  if (exists || !tz) return COMMON_TIMEZONES;
  return [{ id: tz, label: `${tz} (Detected)`, offset: 'Local' }, ...COMMON_TIMEZONES];
}

export function filterTimezones(query: string, detected?: string): TimezoneOption[] {
  const list = getTimezoneListWithDetected(detected);
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (t) =>
      t.id.toLowerCase().includes(q) ||
      t.label.toLowerCase().includes(q) ||
      t.offset.toLowerCase().includes(q)
  );
}
