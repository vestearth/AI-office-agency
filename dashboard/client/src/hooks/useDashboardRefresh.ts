import { useEffect } from 'react';
import { INSIGHTS_REFRESH_EVENT } from '../dashboardStream';

/** Load the active Insights view on mount and whenever the run stream changes. */
export function useDashboardRefresh(load: (signal: AbortSignal) => void) {
  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      load(controller.signal);
    };
    refresh();
    window.addEventListener(INSIGHTS_REFRESH_EVENT, refresh);
    return () => {
      controller?.abort();
      window.removeEventListener(INSIGHTS_REFRESH_EVENT, refresh);
    };
  }, [load]);
}
