import React from 'react';
import { EmptyState } from '@/src/components/ui/EmptyState';

interface DashboardEmptyProps {
  onAddEntry?: () => void;
  onLoadDemoData?: () => void;
  loadingDemo?: boolean;
  primaryActionLabel?: string;
}

export default function DashboardEmpty({
  onAddEntry,
  onLoadDemoData,
  loadingDemo = false,
  primaryActionLabel = 'Start by Logging Your First Day',
}: DashboardEmptyProps) {
  return (
    <EmptyState
      variant="dashboard"
      primaryActionLabel={primaryActionLabel}
      onPrimaryAction={onAddEntry}
      secondaryActionLabel={onLoadDemoData ? 'Load 35-Day Demo Data' : undefined}
      onSecondaryAction={onLoadDemoData}
      secondaryLoading={loadingDemo}
    />
  );
}
