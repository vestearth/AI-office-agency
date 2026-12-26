import type { MouseEvent } from 'react';
import './usage.css';
import type { QuotaWindow, ToolSummary, UsageTool } from '../../../shared/usage';
import { navigateTo } from '../navigation';
import { barLevel, isStale, mainTokens } from './usageState';
import { ENABLE_HINT, PAGE_TITLE, RESET_DONE, STALE, TOOL_LABEL, quotaStateText, readAgo, resetText, todayLine, windowLabel } from './usageText';

export interface UsageCardProps {
  usage: ToolSummary;
  /** The office zone the usage answer carries. */
  timeZone: string;
  /** On the home strip the whole card is one link to the usage page. */
  link: boolean;
}

function WindowRow({ tool, w, now, timeZone }: { tool: UsageTool; w: QuotaWindow; now: Date; timeZone: string }) {
  const label = windowLabel(w);
  if (w.reset) {
    return (
      <li className="usage-window">
        <span>{label}</span>
        <span className="usage-reset">{RESET_DONE}</span>
      </li>
    );
  }
  const percent = w.usedPercent === null ? null : Math.max(0, Math.round(w.usedPercent));
  const capped = Math.min(100, percent ?? 0);
  return (
    <li className="usage-window">
      <span>{label}</span>
      {percent !== null && (
        <>
          <div className="usage-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={capped} aria-label={`${TOOL_LABEL[tool]} ${label}`}>
            <div className={`usage-bar-fill usage-${barLevel(percent)}`} style={{ width: `${capped}%` }} />
          </div>
          <span className="usage-num">{percent}%</span>
        </>
      )}
      {w.resetsAt !== null && <span className="usage-when">{resetText(w.resetsAt, now, timeZone)}</span>}
    </li>
  );
}

/** A plain left click stays in the app; any other click keeps what the browser does with a link. */
function openUsage(e: MouseEvent) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigateTo('usage');
}

/** One AI tool's quota windows, today's tokens and the age of the reading. */
export default function UsageCard({ usage, timeZone, link }: UsageCardProps) {
  const now = new Date();
  const { tool, quota, today } = usage;
  const stale = isStale(quota.readAt, now);
  const body = (
    <>
      {quota.state === 'ok' ? (
        <ul className={stale ? 'usage-windows usage-old' : 'usage-windows'}>
          {quota.windows.map((w, i) => <WindowRow key={`${w.kind}-${w.minutes}-${i}`} tool={tool} w={w} now={now} timeZone={timeZone} />)}
        </ul>
      ) : <p className="usage-state">{quotaStateText(tool, quota.state)}</p>}
      {quota.state === 'not_set_up' && tool === 'claude' && !link && <p className="usage-hint">{ENABLE_HINT}</p>}
      {quota.state === 'unreadable' && quota.detail !== null && <p className="usage-detail" title={quota.detail}>{quota.detail}</p>}
      <p className="usage-foot">
        <span>{todayLine(mainTokens(today))}</span>
        {quota.readAt !== null && <span>{readAgo(quota.readAt, now)}</span>}
        {stale && <span className="usage-stale">{STALE}</span>}
      </p>
    </>
  );
  return link
    ? <a className="usage-card" href="?tab=usage" title={PAGE_TITLE} onClick={openUsage}>{body}</a>
    : <div className="usage-card">{body}</div>;
}
