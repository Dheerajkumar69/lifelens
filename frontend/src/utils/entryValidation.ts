/**
 * Client-side validation & bounds for Daily Entry form (Section 3.3).
 */

export const DAILY_ENTRY_BOUNDS = {
  sleep_hours: { min: 0, max: 24 },
  sleep_quality: { min: 1, max: 5 },
  resting_heart_rate: { min: 30, max: 220 },
  screen_time_hours: { min: 0, max: 24 },
  social_media_hours: { min: 0, max: 24 },
  unlock_count: { min: 0, max: 1000 },
  steps: { min: 0, max: 100000 },
  active_minutes: { min: 0, max: 1440 },
  calories_burned: { min: 0, max: 10000 },
  deep_work_hours: { min: 0, max: 24 },
  tasks_completed: { min: 0, max: 200 },
  daily_spend: { min: 0, max: 1000000 },
  mood_score: { min: 1, max: 10 },
  energy_level: { min: 1, max: 5 },
  notes_max_length: 1000,
} as const;

export interface DailyEntryFormValues {
  date: string;
  todayStr?: string;
  sleep_hours: number;
  sleep_quality: number;
  sleep_bedtime?: string | null;
  resting_heart_rate?: number | null;
  screen_time_hours: number;
  social_media_hours?: number | null;
  unlock_count?: number | null;
  steps: number;
  active_minutes?: number | null;
  calories_burned?: number | null;
  deep_work_hours: number;
  tasks_completed?: number | null;
  daily_spend: number;
  mood_score?: number | null;
  energy_level?: number | null;
  notes?: string | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function getTodayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function validateDailyEntryForm(values: DailyEntryFormValues): ValidationResult {
  const errors: Record<string, string> = {};
  const today = values.todayStr || getTodayIsoLocal();

  if (!values.date || !DATE_RE.test(values.date)) {
    errors.date = 'Date must be in YYYY-MM-DD format.';
  } else if (values.date > today) {
    errors.date = 'Entry date cannot be in the future.';
  }

  if (
    typeof values.sleep_hours !== 'number' ||
    Number.isNaN(values.sleep_hours) ||
    values.sleep_hours < DAILY_ENTRY_BOUNDS.sleep_hours.min ||
    values.sleep_hours > DAILY_ENTRY_BOUNDS.sleep_hours.max
  ) {
    errors.sleep_hours = 'Sleep duration must be between 0 and 24 hours.';
  }

  if (
    typeof values.sleep_quality !== 'number' ||
    Number.isNaN(values.sleep_quality) ||
    values.sleep_quality < DAILY_ENTRY_BOUNDS.sleep_quality.min ||
    values.sleep_quality > DAILY_ENTRY_BOUNDS.sleep_quality.max
  ) {
    errors.sleep_quality = 'Sleep quality must be between 1 and 5.';
  }

  const bedtime = values.sleep_bedtime?.trim();
  if (bedtime && !TIME_RE.test(bedtime)) {
    errors.sleep_bedtime = 'Bedtime must be in HH:MM format (00:00–23:59).';
  }

  if (
    values.resting_heart_rate !== undefined &&
    values.resting_heart_rate !== null &&
    (Number.isNaN(values.resting_heart_rate) ||
      !Number.isFinite(values.resting_heart_rate) ||
      values.resting_heart_rate < DAILY_ENTRY_BOUNDS.resting_heart_rate.min ||
      values.resting_heart_rate > DAILY_ENTRY_BOUNDS.resting_heart_rate.max)
  ) {
    errors.resting_heart_rate = 'Resting heart rate must be between 30 and 220 bpm.';
  }

  if (
    typeof values.screen_time_hours !== 'number' ||
    Number.isNaN(values.screen_time_hours) ||
    values.screen_time_hours < DAILY_ENTRY_BOUNDS.screen_time_hours.min ||
    values.screen_time_hours > DAILY_ENTRY_BOUNDS.screen_time_hours.max
  ) {
    errors.screen_time_hours = 'Screen time must be between 0 and 24 hours.';
  }

  if (values.social_media_hours !== undefined && values.social_media_hours !== null) {
    if (
      Number.isNaN(values.social_media_hours) ||
      values.social_media_hours < DAILY_ENTRY_BOUNDS.social_media_hours.min ||
      values.social_media_hours > DAILY_ENTRY_BOUNDS.social_media_hours.max
    ) {
      errors.social_media_hours = 'Social media time must be between 0 and 24 hours.';
    } else if (
      typeof values.screen_time_hours === 'number' &&
      !Number.isNaN(values.screen_time_hours) &&
      values.social_media_hours > values.screen_time_hours
    ) {
      errors.social_media_hours = 'Social media time cannot exceed total screen time.';
    }
  }

  if (
    values.unlock_count !== undefined &&
    values.unlock_count !== null &&
    (Number.isNaN(values.unlock_count) ||
      !Number.isFinite(values.unlock_count) ||
      values.unlock_count < DAILY_ENTRY_BOUNDS.unlock_count.min ||
      values.unlock_count > DAILY_ENTRY_BOUNDS.unlock_count.max)
  ) {
    errors.unlock_count = `Device unlocks must be between 0 and ${DAILY_ENTRY_BOUNDS.unlock_count.max}.`;
  }

  if (
    typeof values.steps !== 'number' ||
    Number.isNaN(values.steps) ||
    !Number.isInteger(values.steps) ||
    values.steps < DAILY_ENTRY_BOUNDS.steps.min ||
    values.steps > DAILY_ENTRY_BOUNDS.steps.max
  ) {
    errors.steps = 'Steps must be a whole number between 0 and 100,000.';
  }

  if (
    values.active_minutes !== undefined &&
    values.active_minutes !== null &&
    (Number.isNaN(values.active_minutes) ||
      values.active_minutes < 0 ||
      values.active_minutes > DAILY_ENTRY_BOUNDS.active_minutes.max)
  ) {
    errors.active_minutes = 'Active minutes must be between 0 and 1,440.';
  }

  if (
    values.calories_burned !== undefined &&
    values.calories_burned !== null &&
    (Number.isNaN(values.calories_burned) ||
      !Number.isFinite(values.calories_burned) ||
      values.calories_burned < DAILY_ENTRY_BOUNDS.calories_burned.min ||
      values.calories_burned > DAILY_ENTRY_BOUNDS.calories_burned.max)
  ) {
    errors.calories_burned = `Calories burned must be between 0 and ${DAILY_ENTRY_BOUNDS.calories_burned.max}.`;
  }

  if (
    typeof values.deep_work_hours !== 'number' ||
    Number.isNaN(values.deep_work_hours) ||
    values.deep_work_hours < DAILY_ENTRY_BOUNDS.deep_work_hours.min ||
    values.deep_work_hours > DAILY_ENTRY_BOUNDS.deep_work_hours.max
  ) {
    errors.deep_work_hours = 'Deep work hours must be between 0 and 24.';
  }

  if (
    values.tasks_completed !== undefined &&
    values.tasks_completed !== null &&
    (Number.isNaN(values.tasks_completed) ||
      !Number.isFinite(values.tasks_completed) ||
      values.tasks_completed < DAILY_ENTRY_BOUNDS.tasks_completed.min ||
      values.tasks_completed > DAILY_ENTRY_BOUNDS.tasks_completed.max)
  ) {
    errors.tasks_completed = `Tasks completed must be between 0 and ${DAILY_ENTRY_BOUNDS.tasks_completed.max}.`;
  }

  if (
    typeof values.daily_spend !== 'number' ||
    Number.isNaN(values.daily_spend) ||
    !Number.isFinite(values.daily_spend) ||
    values.daily_spend < DAILY_ENTRY_BOUNDS.daily_spend.min ||
    values.daily_spend > DAILY_ENTRY_BOUNDS.daily_spend.max
  ) {
    errors.daily_spend = `Daily spend must be between 0 and ${DAILY_ENTRY_BOUNDS.daily_spend.max}.`;
  }

  if (values.mood_score !== undefined && values.mood_score !== null) {
    if (
      Number.isNaN(values.mood_score) ||
      values.mood_score < DAILY_ENTRY_BOUNDS.mood_score.min ||
      values.mood_score > DAILY_ENTRY_BOUNDS.mood_score.max
    ) {
      errors.mood_score = 'Mood score must be between 1 and 10.';
    }
  }

  if (values.energy_level !== undefined && values.energy_level !== null) {
    if (
      Number.isNaN(values.energy_level) ||
      values.energy_level < DAILY_ENTRY_BOUNDS.energy_level.min ||
      values.energy_level > DAILY_ENTRY_BOUNDS.energy_level.max
    ) {
      errors.energy_level = 'Energy level must be between 1 and 5.';
    }
  }

  if (values.notes && values.notes.length > DAILY_ENTRY_BOUNDS.notes_max_length) {
    errors.notes = `Notes cannot exceed ${DAILY_ENTRY_BOUNDS.notes_max_length} characters.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
