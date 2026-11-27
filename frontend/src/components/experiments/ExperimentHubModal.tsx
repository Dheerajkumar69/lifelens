import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  TextInput,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { experimentsApi } from '@/src/services/api';
import {
  extractTemplateCategories,
  filterExperimentTemplates,
  formatMetricLabel,
} from '@/src/utils/experimentTemplates';
import type {
  Experiment,
  ExperimentTemplate,
  ActiveExperimentProgress,
  ExperimentCreate,
} from '@/src/types/api.types';

interface ExperimentHubModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenCreate: (initialData?: Partial<ExperimentCreate>) => void;
  onOpenEvaluation: (experimentId: string) => void;
}

type TabType = 'active' | 'templates' | 'history';

export function ExperimentHubModal({
  visible,
  onClose,
  onOpenCreate,
  onOpenEvaluation,
}: ExperimentHubModalProps) {
  const [tab, setTab] = useState<TabType>('active');
  const [activeList, setActiveList] = useState<ActiveExperimentProgress[]>([]);
  const [historyList, setHistoryList] = useState<Experiment[]>([]);
  const [templates, setTemplates] = useState<ExperimentTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [previewTemplate, setPreviewTemplate] = useState<ExperimentTemplate | null>(null);

  const templateCategories = useMemo(() => extractTemplateCategories(templates), [templates]);
  const filteredTemplates = useMemo(
    () => filterExperimentTemplates(templates, searchQuery, selectedCategory),
    [templates, searchQuery, selectedCategory]
  );

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [activeData, historyData, tplData] = await Promise.all([
        experimentsApi.getActive().catch(() => []),
        experimentsApi.list('COMPLETED', 1, 20).catch(() => []),
        experimentsApi.getTemplates().catch(() => []),
      ]);
      setActiveList(activeData);
      setHistoryList(historyData);
      setTemplates(tplData);
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      loadData();
    }
  }, [visible, loadData]);

  const handleStartTemplate = (tpl: ExperimentTemplate) => {
    onClose();
    onOpenCreate({
      title: tpl.title,
      hypothesis: tpl.hypothesis,
      target_metric: tpl.target_metric,
      desired_direction: tpl.desired_direction,
      intervention_rule: tpl.intervention_rule,
      duration_days: tpl.duration_days,
    });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.container}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.headerTitle}>Experimentation Hub</Text>
              <Text style={styles.headerSubtitle}>
                Design, test & evaluate personal lifestyle interventions
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close hub"
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          {/* Tab Selector */}
          <View style={styles.tabTrack}>
            <Pressable
              style={[styles.tabBtn, tab === 'active' && styles.tabBtnActive]}
              onPress={() => setTab('active')}
            >
              <Text style={[styles.tabText, tab === 'active' && styles.tabTextActive]}>
                Active ({activeList.length})
              </Text>
            </Pressable>

            <Pressable
              style={[styles.tabBtn, tab === 'templates' && styles.tabBtnActive]}
              onPress={() => setTab('templates')}
            >
              <Text style={[styles.tabText, tab === 'templates' && styles.tabTextActive]}>
                Templates ({templates.length})
              </Text>
            </Pressable>

            <Pressable
              style={[styles.tabBtn, tab === 'history' && styles.tabBtnActive]}
              onPress={() => setTab('history')}
            >
              <Text style={[styles.tabText, tab === 'history' && styles.tabTextActive]}>
                History ({historyList.length})
              </Text>
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
            >
              {/* TAB 1: ACTIVE */}
              {tab === 'active' && (
                <>
                  {activeList.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Ionicons name="flask-outline" size={40} color={colors.textMuted} />
                      <Text style={styles.emptyTitle}>No Active Experiments</Text>
                      <Text style={styles.emptySub}>
                        Pick a scientific template or create a custom experiment to test a
                        hypothesis.
                      </Text>
                      <Pressable
                        style={styles.createActionBtn}
                        onPress={() => {
                          onClose();
                          onOpenCreate();
                        }}
                      >
                        <Ionicons name="add" size={16} color="#FFFFFF" />
                        <Text style={styles.createActionText}>Start an Experiment</Text>
                      </Pressable>
                    </View>
                  ) : (
                    activeList.map((item) => (
                      <View key={item.experiment.id} style={styles.activeExpItem}>
                        <View style={styles.expItemHeader}>
                          <Text style={styles.expItemTitle}>{item.experiment.title}</Text>
                          <View style={styles.expDayTag}>
                            <Text style={styles.expDayTagText}>
                              Day {item.current_day}/{item.total_days}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.expItemRule}>
                          Rule: {item.experiment.intervention_rule}
                        </Text>
                        <View style={styles.expStatsRow}>
                          <Text style={styles.expStatItem}>
                            Adherence: {item.current_adherence_rate}%
                          </Text>
                          <Text style={styles.expStatItem}>
                            Baseline: {item.baseline_mean ?? '—'}
                          </Text>
                          <Text style={styles.expStatItem}>
                            Current: {item.current_treatment_mean ?? '—'}
                          </Text>
                        </View>
                        <Pressable
                          style={styles.evalItemBtn}
                          onPress={() => {
                            onClose();
                            onOpenEvaluation(item.experiment.id);
                          }}
                        >
                          <Text style={styles.evalItemBtnText}>Open Statistical Evaluation</Text>
                          <Ionicons name="chevron-forward" size={14} color={colors.darkButton} />
                        </Pressable>
                      </View>
                    ))
                  )}
                </>
              )}

              {/* TAB 2: TEMPLATES */}
              {tab === 'templates' && (
                <View style={styles.templateList}>
                  {/* Search Bar */}
                  <View style={styles.searchRow}>
                    <Ionicons name="search" size={16} color={colors.textMuted} />
                    <TextInput
                      style={styles.searchInput}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder="Search templates, metrics, habits..."
                      placeholderTextColor={colors.textMuted}
                      accessibilityLabel="Search experiment templates"
                    />
                    {searchQuery.length > 0 ? (
                      <Pressable
                        onPress={() => setSearchQuery('')}
                        accessibilityLabel="Clear search"
                        accessibilityRole="button"
                      >
                        <Ionicons name="close-circle" size={16} color={colors.textMuted} />
                      </Pressable>
                    ) : null}
                  </View>

                  {/* Category Filter Pills */}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.categoryFilterRow}
                  >
                    {templateCategories.map((cat) => {
                      const active = cat === selectedCategory;
                      return (
                        <Pressable
                          key={cat}
                          onPress={() => setSelectedCategory(cat)}
                          style={[styles.filterPill, active && styles.filterPillActive]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                            {cat}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  {filteredTemplates.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Ionicons name="search-outline" size={34} color={colors.textMuted} />
                      <Text style={styles.emptyTitle}>No Matching Templates</Text>
                      <Text style={styles.emptySub}>
                        Try clearing your search or selecting another category.
                      </Text>
                      <Pressable
                        style={styles.createActionBtn}
                        onPress={() => {
                          setSearchQuery('');
                          setSelectedCategory('All');
                        }}
                      >
                        <Text style={styles.createActionText}>Reset Filters</Text>
                      </Pressable>
                    </View>
                  ) : (
                    filteredTemplates.map((tpl) => {
                      const difficulty = tpl.difficulty || 'Moderate';
                      const timeCommitment = tpl.estimated_time_commitment || '15 min / day';
                      return (
                        <View key={tpl.id} style={styles.templateListItem}>
                          <View style={styles.templateHeader}>
                            <View style={styles.tplBadgesLeft}>
                              <View style={styles.tplCategoryPill}>
                                <Text style={styles.tplCategoryText}>{tpl.category}</Text>
                              </View>
                              <View
                                style={[
                                  styles.difficultyPill,
                                  difficulty === 'Easy' && styles.difficultyEasy,
                                  difficulty === 'Challenging' && styles.difficultyHard,
                                ]}
                              >
                                <Text style={styles.difficultyText}>{difficulty}</Text>
                              </View>
                            </View>
                            <Text style={styles.tplDuration}>{tpl.duration_days} Days</Text>
                          </View>

                          <Text style={styles.tplTitle}>{tpl.title}</Text>

                          <View style={styles.tplMetaRow}>
                            <Ionicons name="time-outline" size={13} color={colors.secondaryText} />
                            <Text style={styles.tplMetaText}>{timeCommitment}</Text>
                            <Text style={styles.tplMetaDot}>·</Text>
                            <Ionicons name="analytics-outline" size={13} color={colors.secondaryText} />
                            <Text style={styles.tplMetaText}>
                              {formatMetricLabel(tpl.target_metric)}
                            </Text>
                          </View>

                          <Text style={styles.tplRule}>
                            <Text style={{ fontWeight: '700' }}>Rule: </Text>
                            {tpl.intervention_rule}
                          </Text>
                          <Text style={styles.tplRationale}>{tpl.scientific_rationale}</Text>

                          <View style={styles.tplActionsRow}>
                            <Pressable
                              style={styles.tplPreviewBtn}
                              onPress={() => setPreviewTemplate(tpl)}
                              accessibilityRole="button"
                              accessibilityLabel={`Preview ${tpl.title}`}
                            >
                              <Ionicons name="eye-outline" size={14} color={colors.darkButton} />
                              <Text style={styles.tplPreviewBtnText}>Preview</Text>
                            </Pressable>
                            <Pressable
                              style={[styles.tplStartBtn, { flex: 1, marginTop: 0 }]}
                              onPress={() => handleStartTemplate(tpl)}
                              accessibilityRole="button"
                              accessibilityLabel={`Start challenge ${tpl.title}`}
                            >
                              <Ionicons name="play" size={14} color="#FFFFFF" />
                              <Text style={styles.tplStartBtnText}>
                                Start {tpl.duration_days}-Day Challenge
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
              )}

              {/* TAB 3: HISTORY */}
              {tab === 'history' && (
                <>
                  {historyList.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Ionicons name="time-outline" size={38} color={colors.textMuted} />
                      <Text style={styles.emptyTitle}>No Completed Experiments Yet</Text>
                      <Text style={styles.emptySub}>
                        Once an experiment concludes, your statistical deltas, verdicts, and
                        reflections are preserved here.
                      </Text>
                    </View>
                  ) : (
                    historyList.map((exp) => (
                      <View key={exp.id} style={styles.historyCard}>
                        <View style={styles.historyHeader}>
                          <Text style={styles.historyTitle}>{exp.title}</Text>
                          <View
                            style={[
                              styles.verdictBadge,
                              exp.outcome_verdict === 'SUCCESS' && styles.verdictSuccess,
                              exp.outcome_verdict === 'PARTIAL_SUCCESS' && styles.verdictPartial,
                              exp.outcome_verdict === 'NO_EFFECT' && styles.verdictNoEffect,
                            ]}
                          >
                            <Text style={styles.verdictBadgeText}>{exp.outcome_verdict}</Text>
                          </View>
                        </View>
                        <Text style={styles.historyDates}>
                          {exp.start_date} to {exp.end_date} · {exp.duration_days} days
                        </Text>
                        {exp.evaluation_summary && (
                          <Text style={styles.historySummary} numberOfLines={3}>
                            {exp.evaluation_summary}
                          </Text>
                        )}
                        <View style={styles.historyFooter}>
                          <Text style={styles.historyDelta}>
                            Delta:{' '}
                            {exp.outcome_delta !== null
                              ? exp.outcome_delta > 0
                                ? `+${exp.outcome_delta.toFixed(1)}`
                                : exp.outcome_delta.toFixed(1)
                              : '—'}
                            {exp.outcome_delta_pct !== null ? ` (${exp.outcome_delta_pct}%)` : ''}
                          </Text>
                          {exp.adopted_as_habit && (
                            <View style={styles.habitBadge}>
                              <Ionicons name="checkmark-circle" size={12} color={colors.green} />
                              <Text style={styles.habitBadgeText}>Adopted as Habit</Text>
                            </View>
                          )}
                        </View>
                      </View>
                    ))
                  )}
                </>
              )}
            </ScrollView>
          )}

          {/* Footer Action */}
          <View style={styles.footer}>
            <Pressable
              style={styles.newExpBtn}
              onPress={() => {
                onClose();
                onOpenCreate();
              }}
              accessibilityRole="button"
            >
              <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.newExpBtnText}>Create Custom Experiment</Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Template Preview Sheet */}
      <Modal
        visible={previewTemplate !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setPreviewTemplate(null)}
      >
        <View style={styles.overlay}>
          <View style={styles.previewSheet}>
            {previewTemplate ? (
              <>
                <View style={styles.previewHeader}>
                  <View style={styles.tplBadgesLeft}>
                    <View style={styles.tplCategoryPill}>
                      <Text style={styles.tplCategoryText}>{previewTemplate.category}</Text>
                    </View>
                    <View
                      style={[
                        styles.difficultyPill,
                        (previewTemplate.difficulty || 'Moderate') === 'Easy' && styles.difficultyEasy,
                        (previewTemplate.difficulty || 'Moderate') === 'Challenging' &&
                          styles.difficultyHard,
                      ]}
                    >
                      <Text style={styles.difficultyText}>
                        {previewTemplate.difficulty || 'Moderate'}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => setPreviewTemplate(null)}
                    style={styles.closeBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Close preview"
                  >
                    <Ionicons name="close" size={18} color={colors.textSecondary} />
                  </Pressable>
                </View>

                <ScrollView
                  style={styles.previewBody}
                  contentContainerStyle={styles.previewBodyContent}
                  showsVerticalScrollIndicator={false}
                >
                  <Text style={styles.previewTitle}>{previewTemplate.title}</Text>

                  <View style={styles.previewStatsRow}>
                    <View style={styles.previewStatBox}>
                      <Text style={styles.previewStatLabel}>DURATION</Text>
                      <Text style={styles.previewStatVal}>{previewTemplate.duration_days} Days</Text>
                    </View>
                    <View style={styles.previewStatBox}>
                      <Text style={styles.previewStatLabel}>COMMITMENT</Text>
                      <Text style={styles.previewStatVal}>
                        {previewTemplate.estimated_time_commitment || '15 min / day'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.previewSection}>
                    <Text style={styles.previewSectionTitle}>WHAT THIS EXPERIMENT TRACKS</Text>
                    <Text style={styles.previewSectionText}>
                      {previewTemplate.what_it_tracks ||
                        `Tracks ${formatMetricLabel(previewTemplate.target_metric)} (${
                          previewTemplate.desired_direction === 'INCREASE'
                            ? 'target: Increase ↑'
                            : 'target: Decrease ↓'
                        }) against your 14-day baseline, plus daily adherence check-ins.`}
                    </Text>
                    <View style={styles.metricTagRow}>
                      <View style={styles.metricTag}>
                        <Ionicons name="pulse-outline" size={13} color="#1D4ED8" />
                        <Text style={styles.metricTagText}>
                          {formatMetricLabel(previewTemplate.target_metric)}
                        </Text>
                      </View>
                      <View style={styles.metricTag}>
                        <Ionicons
                          name={
                            previewTemplate.desired_direction === 'INCREASE'
                              ? 'trending-up'
                              : 'trending-down'
                          }
                          size={13}
                          color="#15803D"
                        />
                        <Text style={styles.metricTagText}>
                          Goal: {previewTemplate.desired_direction === 'INCREASE' ? 'Increase' : 'Decrease'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.previewSection}>
                    <Text style={styles.previewSectionTitle}>INTERVENTION RULE</Text>
                    <Text style={styles.previewSectionText}>{previewTemplate.intervention_rule}</Text>
                  </View>

                  <View style={styles.previewSection}>
                    <Text style={styles.previewSectionTitle}>HYPOTHESIS</Text>
                    <Text style={styles.previewSectionText}>{previewTemplate.hypothesis}</Text>
                  </View>

                  <View style={styles.previewSection}>
                    <Text style={styles.previewSectionTitle}>SCIENTIFIC RATIONALE</Text>
                    <Text style={[styles.previewSectionText, { fontStyle: 'italic' }]}>
                      {previewTemplate.scientific_rationale}
                    </Text>
                  </View>
                </ScrollView>

                <View style={styles.previewFooter}>
                  <Pressable
                    style={styles.previewBackBtn}
                    onPress={() => setPreviewTemplate(null)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.previewBackText}>Back</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.newExpBtn, { flex: 1 }]}
                    onPress={() => {
                      const tpl = previewTemplate;
                      setPreviewTemplate(null);
                      handleStartTemplate(tpl);
                    }}
                    accessibilityRole="button"
                  >
                    <Ionicons name="play" size={16} color="#FFFFFF" />
                    <Text style={styles.newExpBtnText}>Launch Experiment</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(36, 36, 36, 0.45)',
    justifyContent: 'flex-end',
  },
  container: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    maxHeight: '94%',
    paddingTop: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.primaryText,
  },
  headerSubtitle: {
    fontSize: 12,
    color: colors.secondaryText,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabTrack: {
    flexDirection: 'row',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: colors.darkButton,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.secondaryText,
  },
  tabTextActive: {
    color: colors.darkButton,
    fontWeight: '700',
  },
  centerBox: {
    padding: spacing.xxl,
    alignItems: 'center',
  },
  body: {
    maxHeight: 520,
  },
  bodyContent: {
    padding: spacing.xl,
    gap: spacing.md,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primaryText,
  },
  emptySub: {
    fontSize: 13,
    color: colors.secondaryText,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: spacing.lg,
  },
  createActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.darkButton,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    marginTop: spacing.md,
  },
  createActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  activeExpItem: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  expItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  expItemTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
    flex: 1,
  },
  expDayTag: {
    backgroundColor: '#FFEDE1',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  expDayTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.darkButton,
  },
  expItemRule: {
    fontSize: 12,
    color: colors.secondaryText,
  },
  expStatsRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginVertical: 4,
  },
  expStatItem: {
    fontSize: 11,
    color: colors.secondaryText,
  },
  evalItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: 4,
  },
  evalItemBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.darkButton,
  },
  templateList: {
    gap: spacing.md,
  },
  templateListItem: {
    backgroundColor: colors.secondary,
    borderRadius: radius.xl,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  templateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tplCategoryPill: {
    backgroundColor: '#EFF5FA',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  tplCategoryText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  tplDuration: {
    fontSize: 11,
    color: colors.secondaryText,
  },
  tplTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  tplRule: {
    fontSize: 12,
    color: colors.secondaryText,
  },
  tplRationale: {
    fontSize: 11,
    color: colors.secondaryText,
    fontStyle: 'italic',
    lineHeight: 15,
  },
  tplStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.darkButton,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    marginTop: spacing.xs,
  },
  tplStartBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  historyCard: {
    backgroundColor: colors.secondary,
    borderRadius: radius.xl,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  historyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
    flex: 1,
  },
  verdictBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  verdictSuccess: {
    backgroundColor: '#EDF5DC',
  },
  verdictPartial: {
    backgroundColor: '#FFEDE1',
  },
  verdictNoEffect: {
    backgroundColor: '#F1E8E3',
  },
  verdictBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryText,
  },
  historyDates: {
    fontSize: 11,
    color: colors.secondaryText,
  },
  historySummary: {
    fontSize: 12,
    color: colors.secondaryText,
    lineHeight: 16,
    marginVertical: 2,
  },
  historyFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  historyDelta: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.darkButton,
  },
  habitBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  habitBadgeText: {
    fontSize: 11,
    color: '#2E7D32',
    fontWeight: '600',
  },
  footer: {
    padding: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  newExpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.darkButton,
    paddingVertical: spacing.md,
    borderRadius: radius.full,
  },
  newExpBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: Platform.OS === 'ios' ? spacing.sm : 4,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: colors.primaryText,
    paddingVertical: 4,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
  },
  categoryFilterRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: 2,
  },
  filterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterPillActive: {
    backgroundColor: colors.darkButton,
    borderColor: colors.darkButton,
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.secondaryText,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  tplBadgesLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  difficultyPill: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  difficultyEasy: {
    backgroundColor: '#DCFCE7',
  },
  difficultyHard: {
    backgroundColor: '#FEE2E2',
  },
  difficultyText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryText,
  },
  tplMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  tplMetaText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.secondaryText,
  },
  tplMetaDot: {
    fontSize: 11,
    color: colors.textMuted,
    marginHorizontal: 2,
  },
  tplActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  tplPreviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
  },
  tplPreviewBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.darkButton,
  },
  previewSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    maxHeight: '88%',
    paddingTop: spacing.lg,
  },
  previewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  previewBody: {
    maxHeight: 460,
  },
  previewBodyContent: {
    padding: spacing.xl,
    gap: spacing.md,
  },
  previewTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.primaryText,
  },
  previewStatsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  previewStatBox: {
    flex: 1,
    backgroundColor: colors.secondary,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  previewStatVal: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryText,
  },
  previewSection: {
    backgroundColor: colors.secondary,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  previewSectionTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.6,
  },
  previewSectionText: {
    fontSize: 13,
    color: colors.primaryText,
    lineHeight: 19,
  },
  metricTagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: 4,
  },
  metricTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
  },
  metricTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primaryText,
  },
  previewFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  previewBackBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewBackText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryText,
  },
});
