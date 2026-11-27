import type { ExperimentTemplate } from '@/src/types/api.types';

const METRIC_LABELS: Record<string, string> = {
  sleep_hours: 'Sleep Duration (hrs)',
  sleep_quality: 'Sleep Quality (1–5)',
  deep_work_hours: 'Deep Work (hrs/day)',
  steps: 'Daily Steps',
  daily_spend: 'Daily Spend ($)',
  screen_time_hours: 'Total Screen Time (hrs)',
  social_media_hours: 'Social Media Time (hrs)',
  mood_score: 'Mood Score (1–10)',
  active_minutes: 'Active Minutes',
};

export function formatMetricLabel(targetMetric: string): string {
  const key = targetMetric.trim().toLowerCase();
  if (METRIC_LABELS[key]) {
    return METRIC_LABELS[key];
  }
  return key
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function extractTemplateCategories(templates: ExperimentTemplate[]): string[] {
  const seen = new Set<string>();
  const cats: string[] = [];
  for (const tpl of templates) {
    if (tpl.category && !seen.has(tpl.category)) {
      seen.add(tpl.category);
      cats.push(tpl.category);
    }
  }
  return ['All', ...cats];
}

export function filterExperimentTemplates(
  templates: ExperimentTemplate[],
  searchQuery: string,
  selectedCategory: string
): ExperimentTemplate[] {
  const q = searchQuery.trim().toLowerCase();
  const cat = selectedCategory.trim();

  return templates.filter((tpl) => {
    if (cat && cat !== 'All' && tpl.category !== cat) {
      return false;
    }
    if (!q) {
      return true;
    }
    const haystack = [
      tpl.title,
      tpl.category,
      tpl.intervention_rule,
      tpl.hypothesis,
      tpl.target_metric,
      formatMetricLabel(tpl.target_metric),
      tpl.difficulty ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
