import React from 'react';
import { SettingsView } from '@/app/settings';
import { setTreePaneHidden } from '@/components/pane-shell/tree/store';

/** Aggregated settings window – includes SettingsView and any leftover menus */
export function AllSettingsPane() {
  return (
    <SettingsView onClose={() => setTreePaneHidden('spqr:all-settings', true)} />
  );
}
