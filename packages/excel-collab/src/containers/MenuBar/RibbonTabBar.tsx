import React, { memo } from 'react';
import { RIBBON_TABS, type RibbonTab } from '../store';
import { useCoreStore } from '../store';
import { Button } from '../../component/Button';
import i18n from '../../i18n';
import styles from './index.module.css';

const TAB_LABELS: Record<RibbonTab, Parameters<typeof i18n.t>[0]> = {
  home: 'ribbon-home',
  insert: 'ribbon-insert',
  data: 'ribbon-data',
  review: 'ribbon-review',
  view: 'ribbon-view',
};

const TAB_ARIA_LABELS: Record<RibbonTab, string> = {
  home: 'Home',
  insert: 'Insert',
  data: 'Data',
  review: 'Review',
  view: 'View',
};

/** Ribbon tabs, mirroring the Excel for the web tab row. */
export const RibbonTabBar: React.FunctionComponent = memo(() => {
  const ribbonTab = useCoreStore((s) => s.ribbonTab);
  const setRibbonTab = useCoreStore((s) => s.setRibbonTab);
  return (
    <div className={styles['ribbon-tabs']}>
      {RIBBON_TABS.map((tab) => (
        <Button
          key={tab}
          aria-pressed={ribbonTab === tab}
          aria-label={TAB_ARIA_LABELS[tab]}
          data-testid={`menubar-tab-${tab}`}
          className={styles['ribbon-tab']}
          data-active={ribbonTab === tab || undefined}
          variant="quiet"
          onPress={() => setRibbonTab(tab)}
        >
          {i18n.t(TAB_LABELS[tab])}
        </Button>
      ))}
    </div>
  );
});
RibbonTabBar.displayName = 'RibbonTabBar';

export default RibbonTabBar;
