import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type { HomeResponse } from '../../../../shared/home';
import type { UsageSummaryResponse } from '../../../../shared/usage';
import { LOAD } from '../../home/homeText';
import { useHome } from '../../home/useHome';
import type { UsageLoad } from '../../usage/useUsage';
import './office.css';
import { buildOffice } from './officeModel';
import { initialView, reduceOffice, type OfficeAction, type OfficeView } from './officeState';
import OfficeStage from './OfficeStage';
import OfficeNarrow from './OfficeNarrow';
import { usePhoneLayout } from './usePhoneLayout';
import { Detail, RoomList, ToolCards, type QuotaFeed } from './OfficePanels';
import { LOADING, LOAD_FAILED, RETRY, SOURCE_NOTE, generatedLine } from './officeText';

function Ready({ home, stale, usage }: { home: HomeResponse; stale: boolean; usage: UsageLoad<UsageSummaryResponse> }) {
  const model = useMemo(() => buildOffice(home), [home]);
  const reducer = useCallback((view: OfficeView, action: OfficeAction) => reduceOffice(view, action, model), [model]);
  const [view, dispatch] = useReducer(reducer, model, initialView);
  useEffect(() => { dispatch({ type: 'sync' }); }, [model]);
  const phone = usePhoneLayout();
  // Escape and the back button belong to the wide layout; the phone has no focused room to leave.
  useEffect(() => {
    if (phone) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dispatch({ type: 'overview' }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone]);
  const quota: QuotaFeed = { status: usage.status, tools: usage.data?.tools ?? [], timeZone: usage.data?.timezone ?? home.timezone };
  if (phone) return <OfficeNarrow model={model} view={view} dispatch={dispatch} quota={quota} timeZone={home.timezone} generatedAt={home.generatedAt} stale={stale} />;
  return (
    <div className="office-page">
      <OfficeStage model={model} view={view} dispatch={dispatch} only={null} />
      <aside className="office-side">
        {stale && <p className="office-quiet" role="status">{LOAD.stale}</p>}
        <ToolCards model={model} view={view} dispatch={dispatch} quota={quota} timeZone={home.timezone} />
        <RoomList model={model} view={view} dispatch={dispatch} />
        <Detail model={model} view={view} dispatch={dispatch} timeZone={home.timezone} />
        <p className="office-quiet">{SOURCE_NOTE} · {generatedLine(home.generatedAt, home.timezone)}</p>
      </aside>
    </div>
  );
}

export default function OfficePage({ active, usage }: { active: boolean; usage: UsageLoad<UsageSummaryResponse> }) {
  const { load, reload } = useHome(active);
  if (load.status === 'loading') return <div className="office-note" role="status" aria-busy="true">{LOADING}</div>;
  if (load.status === 'failed') {
    return (
      <div className="office-note" role="alert">
        <p>{LOAD_FAILED}</p>
        <button type="button" className="office-btn" onClick={reload}>{RETRY}</button>
      </div>
    );
  }
  return <Ready home={load.home} stale={load.stale} usage={usage} />;
}
