import React, { useEffect, useState } from 'react';
import { host } from '@hermes/plugin-sdk';
import { setTreePaneHidden } from '@/components/pane-shell/tree/store';
import { ForumLevelView } from './game/ForumLevelView';

/** Floating window for the Forum UI */
export function ForumPane() {
  // Placeholder: you can extend this component to interact with bridge-service
  return (
    <ForumLevelView />
  );
}
