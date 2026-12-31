import React, { useState, useEffect, useRef } from 'react';
import './styles/globals.css';
import type { 
  RunSummary, 
  RunDetail, 
  HealthStatus,
  DashboardSseEvent,
  ReviewModelResponse,
  ReviewSummary,
  OfficeLaunch,
} from '../../shared/types';
import {
  type DashboardPanel,
  type DashboardSection,
} from './views/types';
import { MonitorView } from './views/MonitorView';
import { FlowView } from './views/FlowView';
import { ReleaseLadderView } from './views/ReleaseLadderView';
import { ReviewView } from './views/ReviewView';
import { CommandView } from './views/CommandView';
import { KnowledgeReviewsView } from './views/knowledge/KnowledgeReviewsView';
import type { OfficeSettingsView } from '../../shared/officeSettings';
import { apiFetch, apiEventSourceUrl, apiFetchJson } from './api';
import { INSIGHTS_REFRESH_EVENT, publishDashboardStream } from './dashboardStream';
import { ToastProvider } from './components/Toast';
import { NAV_EVENT, defaultPanel, parseAttentionKind, readUrlState, writeUrlState, type NavDetail, type UrlState } from './navigation';
import { distinctTitle } from './views/runTitle';
import { filterRuns, formatMoved, groupByMonth, inScope, prefixCounts, searchElsewhere, type RunScope } from './views/monitorList';
import { idleLabel } from './views/monitorDetail';
import { launchSummary } from './views/officeLaunch';
import { runStatusClass, runStatusLabel } from '../../shared/statusLabels';
import { agentGlyph } from './views/agentDisplay';
import { Search, Clock, Loader2 } from 'lucide-react';
import { OfficeChunkBoundary } from './views/office3d/OfficeChunkBoundary';
import { OfficeLoadBoundary } from './views/office/OfficeLoadBoundary';
import { TAB_LABEL as OFFICE_NEW_LABEL, LOADING as OFFICE_NEW_LOADING } from './views/office/officeText';
import { useOfficeSettings } from './hooks/useOfficeSettings';
import { useUsageSummary } from './usage/useUsage';
import { withUsageMenu } from './usage/usageState';
import UsagePage from './usage/UsagePage';
import { activeMenuId, allowedState, frameMenu, insightsOptions, NO_OFFICE, type MenuEntry } from './officeMenu';
import Frame from './frame/Frame';
import type { FrameMenuItem } from './home/frameContract';
import { useHomePage } from './home/HomePage';
import { FRAME_LABEL, MENU_LABEL } from './home/homeText';
import { healthIssues } from './healthIssues';

const Office3DView = React.lazy(() => import('./views/office3d/Office3DView'));
const OfficePage = React.lazy(() => import('./views/office/OfficePage'));

const App: React.FC = () => {
  // Hydrate tab + selected run from the URL once so deep links / refresh restore state.
  const initialUrl = readUrlState();
  const [activeSection, setActiveSection] = useState<DashboardSection>(initialUrl.tab);
  const [activePanel, setActivePanel] = useState<DashboardPanel>(initialUrl.panel ?? defaultPanel(initialUrl.tab));
  // null until the office answers; the menu then shows only what this office has.
  const { office, failed: officeFailed, reload: reloadOffice } = useOfficeSettings();
  // The one poll of the AI usage summary; the home strip and the usage page both draw from it.
  const usage = useUsageSummary(office?.menu.usage === true, activeSection === 'home' || activeSection === 'usage' || (activeSection === 'command' && activePanel === 'office-new'));
  // What the menu may offer: the office's settings, less usage when this machine is refused.
  const officeView = withUsageMenu(office ?? NO_OFFICE, usage.status);
  const menu = office ? officeView.menu : null;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [runs, setRuns] = useState<RunSummary[]>([]);
  // Review read model per task: verdict/risk/decision and the server's idle rule.
  const [reviews, setReviews] = useState<Map<string, ReviewSummary>>(new Map());
  // Start-button steps running now, by task id (empty for a viewer not on localhost).
  const [running, setRunning] = useState<Map<string, OfficeLaunch>>(new Map());
  useEffect(() => {
    let cancelled = false;
    const poll = () => apiFetchJson<{ launches: OfficeLaunch[] }>('/api/launch/active')
      .then((r) => { if (!cancelled) setRunning(new Map(r.launches.filter((l) => l.kind === 'task').map((l) => [l.key, l]))); })
      .catch(() => { if (!cancelled) setRunning(new Map()); });
    poll();
    const timer = setInterval(poll, 15_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialUrl.run);
  const [attentionKind, setAttentionKind] = useState<string | null>(() => parseAttentionKind(window.location.search));
  const [runDetail, setRunDetail] = useState<RunDetail | null>(null);
  const [runDetailError, setRunDetailError] = useState<string | null>(null);
  const [runDetailLoading, setRunDetailLoading] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [runScope, setRunScope] = useState<RunScope>('active');
  const [runPrefixFilter, setRunPrefixFilter] = useState<string | null>(null);
  const initialScopeCheckedRef = useRef(false);
  const [selectedLogFile, setSelectedLogFile] = useState('');
  const [logContent, setLogContent] = useState<string | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const selectedRunIdRef = useRef<string | null>(null);
  const selectedLogFileRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);
  const refreshInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    fetchInitialData();
    const cleanupSSE = setupSSE();
    return () => {
      cleanupSSE();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  // Keep the URL (?tab=…&run=…) in sync with state — replaceState so tab/run
  // changes don't flood the back stack. Shareable + survives refresh.
  useEffect(() => {
    writeUrlState(activeSection, selectedRunId, activePanel, attentionKind);
  }, [activeSection, selectedRunId, activePanel, attentionKind]);

  // Cross-view navigation bus: any view can deep-link into a tab + run.
  useEffect(() => {
    const onNav = (e: Event) => {
      const detail = (e as CustomEvent<NavDetail>).detail;
      if (!detail) return;
      const allowed = allowedState({ tab: detail.tab, run: detail.run, panel: detail.panel }, menuRef.current);
      setActiveSection(allowed.tab);
      setSelectedRunId(allowed.run);
      setActivePanel(allowed.panel);
      setAttentionKind(detail.kind ?? null);
    };
    window.addEventListener(NAV_EVENT, onNav);
    return () => window.removeEventListener(NAV_EVENT, onNav);
  }, []);

  // Once the office has answered, a link to a page it does not have opens the default page.
  // The usage answer can take the usage page away later.
  useEffect(() => {
    if (!menu) return;
    const allowed = allowedState({ tab: activeSection, run: selectedRunId, panel: activePanel }, menu);
    if (allowed.tab !== activeSection) {
      setActiveSection(allowed.tab);
      setActivePanel(allowed.panel);
    } else if (allowed.panel !== activePanel) {
      setActivePanel(allowed.panel);
    }
  }, [office, usage.status]);

  useEffect(() => {
    if (selectedRunId) {
      // Abort any previous in-flight fetches when selectedRunId changes
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      selectedLogFileRef.current = '';
      setSelectedLogFile('');
      setLogContent(null);
      setLogError(null);
      fetchRunDetail(selectedRunId);
    }
    selectedRunIdRef.current = selectedRunId;
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [selectedRunId]);

  useEffect(() => {
    selectedLogFileRef.current = selectedLogFile;
  }, [selectedLogFile]);

  const fetchInitialData = async (signal?: AbortSignal) => {
    const [healthResult, runsResult, reviewResult] = await Promise.allSettled([
      apiFetchJson<HealthStatus>('/api/health', { signal }),
      apiFetchJson<RunSummary[]>('/api/runs', { signal }),
      apiFetchJson<ReviewModelResponse>('/api/review', { signal }),
    ]);
    if (signal?.aborted) return;

    // Non-fatal: without it Monitor just omits review facts and idle badges.
    if (reviewResult.status === 'fulfilled') {
      setReviews(new Map(reviewResult.value.reviews.map((rv) => [rv.taskId, rv])));
    }

    if (healthResult.status === 'fulfilled') {
      setHealth(healthResult.value);
      setHealthError(null);
    } else {
      setHealth(null);
      setHealthError(healthResult.reason instanceof Error ? healthResult.reason.message : 'Health check failed');
    }

    if (runsResult.status === 'fulfilled') {
      const runsData = runsResult.value;
      setRuns(runsData);
      setRunsError(null);

      if (
        selectedRunIdRef.current &&
        !runsData.some((run: RunSummary) => run.id === selectedRunIdRef.current)
      ) {
        setRunDetail(null);
        setRunDetailError('Selected run not found.');
        selectedLogFileRef.current = '';
        setSelectedLogFile('');
        setLogContent(null);
        setLogError(null);
      }
    } else {
      setRunsError(runsResult.reason instanceof Error ? runsResult.reason.message : 'Run index failed');
    }
    setLoading(false);
  };

  const fetchRunDetail = async (id: string, signal?: AbortSignal) => {
    setRunDetailLoading(true);
    setRunDetailError(null);
    try {
      const res = await apiFetch(`/api/runs/${id}`, { signal });
      if (!res.ok) {
        setRunDetail(null);
        setRunDetailError(res.status === 404 ? 'Selected run not found.' : 'Failed to load run details.');
        return;
      }
      const data = await res.json();
      setRunDetail(data);
      if (selectedLogFileRef.current) {
        const hasSelectedLog = data.artifacts.some(
          (artifact: { type: string; name: string }) =>
            artifact.type === 'log' && artifact.name === selectedLogFileRef.current
        );
        if (!hasSelectedLog) {
          selectedLogFileRef.current = '';
          setSelectedLogFile('');
          setLogContent(null);
          setLogError('Log not found.');
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      console.error('Error fetching run detail:', err);
      setRunDetail(null);
      setRunDetailError('Failed to load run details.');
    } finally {
      setRunDetailLoading(false);
    }
  };

  const fetchLogContent = async (taskId: string, fileName: string, signal?: AbortSignal) => {
    if (!fileName) {
      setLogContent(null);
      setLogError(null);
      return;
    }
    try {
      const res = await apiFetch(`/api/logs/${taskId}/${fileName}`, { signal });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setLogContent(null);
        setLogError(data?.error || 'Log not found');
        return;
      }
      const data = await res.json();
      setLogContent(data.content);
      setLogError(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      console.error('Error fetching log content:', err);
      setLogContent(null);
      setLogError('Failed to load log content.');
    }
  };

  const setupSSE = () => {
    const eventSource = new EventSource(apiEventSourceUrl('/api/events'));
    const onRunsChanged = async (event: MessageEvent<string>) => {
      const update = JSON.parse(event.data) as DashboardSseEvent;
      console.log('Update received:', update);

      // Insights fetches its own data, independent of the shared refresh below.
      window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT));

      // Deduplicate: skip if a refresh is already in flight
      if (refreshInFlightRef.current) return;
      refreshInFlightRef.current = true;

      // Abort any previous in-flight fetches before starting a new refresh cycle
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const { signal } = controller;

      reloadOffice();
      try {
        // Coordinated refresh
        await fetchInitialData(signal);

        if (selectedRunIdRef.current) {
          await fetchRunDetail(selectedRunIdRef.current, signal);
          if (selectedLogFileRef.current) {
            await fetchLogContent(selectedRunIdRef.current, selectedLogFileRef.current, signal);
          }
        }
      } finally {
        refreshInFlightRef.current = false;
      }

      // Command and Review refresh after the shared data has been reconciled.
      window.dispatchEvent(new CustomEvent('dashboard:refresh', { detail: update }));
    };
    eventSource.addEventListener('runs.changed', onRunsChanged);
    const publishStream = (open: boolean) => {
      publishDashboardStream(open);
    };
    eventSource.onopen = () => publishStream(true);
    eventSource.onerror = () => publishStream(false);
    return () => eventSource.close();
  };

  // A deep link to a finished run must still find it in the sidebar, so the
  // first load widens the default Active scope when the selection is outside it.
  useEffect(() => {
    if (initialScopeCheckedRef.current || runs.length === 0) return;
    initialScopeCheckedRef.current = true;
    const selected = runs.find((run) => run.id === selectedRunId);
    if (selected && !inScope(selected.status, 'active')) setRunScope('all');
  }, [runs, selectedRunId]);

  // Keep the selected run in view when it changes or the scope regroups the list
  // (a deep link can land months down the Finished list). Not on every refresh.
  useEffect(() => {
    if (activeSection !== 'monitor' || !selectedRunId) return;
    document.querySelector('.run-item[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeSection, selectedRunId, runScope, loading]);

  const filteredRuns = filterRuns(runs, { scope: runScope, prefix: runPrefixFilter, search });
  const elsewhere = searchElsewhere(runs, { scope: runScope, prefix: runPrefixFilter, search });
  const scopeOptions: Array<{ id: RunScope; label: string }> = [
    { id: 'active', label: 'Active' },
    { id: 'finished', label: 'Finished' },
    { id: 'all', label: 'All' },
  ];
  const scopePrefixes = prefixCounts(runs, runScope);
  const runGroups = runScope === 'active'
    ? [{ key: 'active', label: null as string | null, runs: filteredRuns }]
    : groupByMonth(filteredRuns);

  const officeName = office?.name || NO_OFFICE.name;
  // The tab title is the office's name once the office answers; until then the page keeps its own.
  const firstTitle = useRef(document.title);
  useEffect(() => {
    document.title = office?.name ? office.name : firstTitle.current;
  }, [office]);

  const frameMenuItems = toFrameMenu(
    frameMenu(officeView),
    activeMenuId({ tab: activeSection, run: selectedRunId, panel: activePanel }),
    office,
    // Like the old section tabs: the open run stays selected.
    (target) => {
      setActiveSection(target.tab);
      setActivePanel(target.panel ?? defaultPanel(target.tab));
      setAttentionKind(null);
    },
  );
  const sidebarSummaryLabel = loading
    ? 'Loading runs...'
    : `${filteredRuns.length} of ${runs.length} runs visible`;

  const healthAccent =
    !health && loading
      ? 'var(--status-queued)'
      : !health
      ? 'var(--status-error)'
      : health.status === 'error'
        ? 'var(--status-error)'
        : health.status === 'warning'
          ? '#f59e0b'
          : 'var(--status-success)';
  const healthLabel =
    !health && loading
      ? 'Checking'
      : !health
      ? 'Unavailable'
      : health.status === 'error'
        ? 'Error'
        : health.status === 'warning'
          ? 'Warning'
          : 'Connected';
  const socraticodeProbeRoute = health?.socraticode?.attemptedBackends?.join(' → ');
  const dependencyIssue = health?.socraticode && health.socraticode.status !== 'active'
    ? `SocratiCode ${health.socraticode.status}${socraticodeProbeRoute ? ` (probed ${socraticodeProbeRoute})` : ''}`
    : null;
  const issues = healthIssues({ healthError, runsError, officeFailed, settingsProblems: health?.settingsProblems, dependencyIssue });

  const formatUptime = (seconds?: number) => {
    if (seconds === undefined) return '';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const { home, notice } = useHomePage(activeSection === 'home', usage.data);

  return (
    <ToastProvider>
    <Frame
      officeName={officeName}
      menu={frameMenuItems}
      labels={FRAME_LABEL}
      notice={notice}
      tools={
        <div className="app-health" role="status" aria-live="polite" title={issues.join(' · ') || undefined}>
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', backgroundColor: healthAccent }} />
          <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>Backend {healthLabel}</strong>
          {health && <span className="app-health-summary">· {health.totalRuns ?? 0} runs · up {formatUptime(health.uptime)}</span>}
          {issues.length > 0 && <span className="app-health-issue">· {issues[0]}</span>}
          {(healthError || runsError || officeFailed) && (
            <button type="button" className="app-health-retry" onClick={() => { fetchInitialData(); reloadOffice(); }}>Retry</button>
          )}
        </div>
      }
      home={activeSection === 'home' ? home : null}
      page={activeSection === 'home' ? null : activeSection === 'usage' ? <UsagePage summary={office ? usage : { ...usage, status: 'loading' }} /> : (
      <div className="app-container" style={{ flex: 1, minHeight: 0, height: 'auto' }}>
        {activeSection === 'monitor' && (
        <div className="sidebar">
          <div className="sidebar-header">
          <div className="search-input-shell">
            <Search size={16} className="search-input-icon" />
            <input
              className="search-input"
              type="text"
              aria-label="Search task runs"
              placeholder="Search tasks..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="sidebar-chips" role="group" aria-label="Run scope">
            {scopeOptions.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`section-tab sidebar-chip ${runScope === option.id ? 'active' : ''}`}
                aria-pressed={runScope === option.id}
                onClick={() => { setRunScope(option.id); setRunPrefixFilter(null); }}
              >
                {option.label} {runs.filter((run) => inScope(run.status, option.id)).length}
              </button>
            ))}
          </div>
          {scopePrefixes.length > 1 && (
            <div className="sidebar-chips" role="group" aria-label="Task namespace">
              <button
                type="button"
                className={`section-tab sidebar-chip ${runPrefixFilter === null ? 'active' : ''}`}
                aria-pressed={runPrefixFilter === null}
                onClick={() => setRunPrefixFilter(null)}
              >
                Any prefix
              </button>
              {scopePrefixes.map(({ prefix, count }) => (
                <button
                  key={prefix}
                  type="button"
                  className={`section-tab sidebar-chip ${runPrefixFilter === prefix ? 'active' : ''}`}
                  aria-pressed={runPrefixFilter === prefix}
                  onClick={() => setRunPrefixFilter(runPrefixFilter === prefix ? null : prefix)}
                >
                  {prefix} {count}
                </button>
              ))}
            </div>
          )}
          {elsewhere && (
            <div className="sidebar-search-elsewhere" role="status">
              {elsewhere.count} more {elsewhere.count === 1 ? 'match' : 'matches'} in {elsewhere.scope === 'finished' ? 'Finished' : 'Active'}
              <button type="button" className="action-waits-link" onClick={() => setRunScope('all')}>
                Show all
              </button>
            </div>
          )}
          <div className="sidebar-subhead">
            <span className="sidebar-subhead-label">Task Runs</span>
            <span className="sidebar-subhead-value">{sidebarSummaryLabel}</span>
          </div>
          </div>
        <div className="run-list">
          {loading ? (
            <div className="sidebar-list-state" role="status" aria-label="Loading task runs"><Loader2 className="animate-spin" /></div>
          ) : filteredRuns.length === 0 ? (
            <div className="sidebar-list-state muted-meta">No runs found</div>
          ) : (
            runGroups.map((group) => (
              <React.Fragment key={group.key}>
              {group.label && (
                <div className="run-group-header">
                  <span>{group.label}</span>
                  <span>{group.runs.length}</span>
                </div>
              )}
              {group.runs.map(run => (
              <button
                type="button"
                key={run.id}
                aria-current={selectedRunId === run.id ? 'true' : undefined}
                className={`run-item ${selectedRunId === run.id ? 'active' : ''}`}
                onClick={() => setSelectedRunId(run.id)}
              >
                <div className="run-item-header">
                  <span className="run-item-id">{run.id}</span>
                  <div className="run-item-badges">
                    {run.workstream && run.workstream !== 'general' && (
                      <span className="status-badge status-unknown">{run.workstream}</span>
                    )}
                    <span className={`status-badge ${runStatusClass(run.status, run.currentStep)}`}>{runStatusLabel(run.status, run.currentStep)}</span>
                  </div>
                </div>
                {distinctTitle(run.id, run.title) ? (
                  <div className="run-item-title" title={run.title}>
                    {run.title}
                  </div>
                ) : (
                  <div className="run-item-title run-item-untitled">(no title recorded)</div>
                )}
                <div className="run-item-updated">
                  {run.currentAgent && run.currentAgent !== 'unknown' && (
                    <span className="run-item-agent">{agentGlyph(run.currentAgent)} {run.currentAgent}</span>
                  )}
                  <Clock size={10} />
                  {formatMoved(run)}
                  {running.get(run.id) && (
                    <span className="running-badge" title={running.get(run.id)!.command}>▶ {launchSummary(running.get(run.id)!)}</span>
                  )}
                  {idleLabel(reviews.get(run.id)) && (
                    <span className="idle-badge">{idleLabel(reviews.get(run.id))}</span>
                  )}
                </div>
              </button>
              ))}
              </React.Fragment>
            ))
          )}
        </div>
        </div>
        )}

      <div className={`main-content ${activeSection === 'command' ? 'main-content-flush' : ''}`}>
        {activeSection === 'command' && (
          <div className="workspace-shell">
            <WorkspaceTabs
              label="Command views"
              options={[
                { id: 'attention', label: 'Attention' },
                { id: 'operations', label: 'Operations' },
                { id: 'office', label: '3D Office' },
                { id: 'office-new', label: OFFICE_NEW_LABEL },
              ]}
              active={activePanel === 'operations' ? 'operations' : activePanel === 'office' ? 'office' : activePanel === 'office-new' ? 'office-new' : 'attention'}
              onSelect={setActivePanel}
            />
            <div className={`workspace-panel ${activePanel === 'operations' || activePanel === 'office' || activePanel === 'office-new' ? 'workspace-panel-fill' : 'workspace-panel-scroll'}`}>
              {activePanel === 'operations'
                ? <CommandView selectedTaskId={selectedRunId} />
                : activePanel === 'office'
                  ? (
                    <OfficeChunkBoundary>
                      <React.Suspense fallback={<div className="sidebar-list-state" role="status">Loading 3D Office…</div>}>
                        <Office3DView selectedTaskId={selectedRunId} />
                      </React.Suspense>
                    </OfficeChunkBoundary>
                  )
                  : activePanel === 'office-new'
                    ? (
                      <OfficeLoadBoundary>
                        <React.Suspense fallback={<div className="sidebar-list-state" role="status">{OFFICE_NEW_LOADING}</div>}>
                          <OfficePage active usage={usage} />
                        </React.Suspense>
                      </OfficeLoadBoundary>
                    )
                    : <ReviewView kind={attentionKind} onKindChange={setAttentionKind} menu={menu} />}
            </div>
          </div>
        )}

        {activeSection === 'monitor' && (
          <MonitorView
            loading={loading}
            health={health}
            healthAccent={healthAccent}
            selectedRunId={selectedRunId}
            runDetail={runDetail}
            review={selectedRunId ? reviews.get(selectedRunId) ?? null : null}
            runs={runs}
            reviews={reviews}
            onSelectRun={setSelectedRunId}
            onDecided={() => {
              fetchInitialData();
              if (selectedRunId) fetchRunDetail(selectedRunId);
            }}
            runDetailLoading={runDetailLoading}
            runDetailError={runDetailError}
            selectedLogFile={selectedLogFile}
            logContent={logContent}
            logError={logError}
            onSelectLogFile={(fileName) => {
              setSelectedLogFile(fileName);
              if (selectedRunId) fetchLogContent(selectedRunId, fileName);
            }}
          />
        )}

        {activeSection === 'analytics' && (
          <div className="insights-workspace">
            <WorkspaceTabs
              label="Insights views"
              options={insightsOptions(menu)}
              active={activePanel === 'readiness' ? 'readiness' : null}
              onSelect={setActivePanel}
            />
            {activePanel === 'readiness' ? (menu?.release ? <ReleaseLadderView /> : null) : <FlowView />}
          </div>
        )}

        {activeSection === 'knowledge' && menu?.knowledge && (
          <KnowledgeReviewsView panel={activePanel} onPanelChange={setActivePanel} />
        )}
      </div>
      </div>
      )}
    />
    </ToastProvider>
  );
};

export default App;

type MenuActive = ReturnType<typeof activeMenuId>;

/** Turns the menu's ids into what the frame draws: labels, the active entry, and what a choice does. */
export function toFrameMenu(entries: MenuEntry[], active: MenuActive, office: OfficeSettingsView | null, go: (target: UrlState) => void): FrameMenuItem[] {
  const linkOf = (id: string) => {
    const at = id.match(/^link:(\d+)$/);
    return at ? office?.links[Number(at[1])] ?? null : null;
  };
  const convert = (entry: MenuEntry, isChild: boolean): FrameMenuItem[] => {
    const link = linkOf(entry.id);
    if (entry.id.startsWith('link:')) {
      // A link opens by its address, and only an https address is drawn.
      if (!link || !link.href.startsWith('https://')) return [];
      return [{ id: entry.id, label: link.label, active: false, onSelect: null, href: link.href, children: [] }];
    }
    const children = entry.children.flatMap((child) => convert(child, true));
    const target = entry.target;
    const isActive = isChild ? active.child === entry.id : active.top === entry.id;
    return [{
      id: entry.id,
      label: MENU_LABEL[entry.id] ?? entry.id,
      active: children.length > 0 ? children.some((c) => c.active) : isActive,
      onSelect: target ? () => go(target) : null,
      href: null,
      children,
    }];
  };
  return entries.flatMap((entry) => convert(entry, false));
}

function WorkspaceTabs({
  label,
  options,
  active,
  onSelect,
}: {
  label: string;
  options: Array<{ id: DashboardPanel; label: string }>;
  active: DashboardPanel;
  onSelect: (panel: DashboardPanel) => void;
}) {
  return (
    <div className="workspace-tabs" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          className={active === option.id ? 'active' : ''}
          aria-pressed={active === option.id}
          onClick={() => onSelect(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
