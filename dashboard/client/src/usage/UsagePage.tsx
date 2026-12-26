import { useEffect, useState } from 'react';
import './usage.css';
import type { UsageDaysResponse, UsageSummaryResponse, UsageTool } from '../../../shared/usage';
import { dateText } from '../home/homeText';
import UsageCard from './UsageCard';
import { chartMax, dayBars, formatTokens, modelRows, type DayBar } from './usageState';
import {
  CACHE_TOGGLE, COLUMN, COST_NOTE, EMPTY_RANGE, LOAD_FAILED, NO_PRICE, PAGE_TITLE, RANGE_GROUP, RANGE_LABEL, RETRY, SCAN, TOOL_LABEL,
} from './usageText';
import { useUsageDays, type UsageLoad } from './useUsage';

const RANGES = [7, 30, 90] as const;
/** The chart's own units: one per day across, this many up. */
const CHART_HEIGHT = 100;

/** A calendar day has no time zone; reading it as UTC keeps it the same day everywhere. */
const dayText = (day: string): string => dateText(day, 'UTC');

function DayChart({ tool, bars, max, withCache }: { tool: UsageTool; bars: DayBar[]; max: number; withCache: boolean }) {
  const first = dayText(bars[0].day);
  const last = dayText(bars[bars.length - 1].day);
  const bar = (x: number, tokens: number, className: string, title: string) => {
    const height = (tokens / max) * CHART_HEIGHT;
    return <rect className={className} x={x + 0.1} width={0.8} y={CHART_HEIGHT - height} height={height}><title>{title}</title></rect>;
  };
  return (
    <figure className="usage-chart">
      <span className="usage-axis">{formatTokens(max)}</span>
      <svg viewBox={`0 0 ${bars.length} ${CHART_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${TOOL_LABEL[tool]} ${first} \u2013 ${last}`}>
        {bars.map((b, i) => (
          <g key={b.day}>
            {withCache && bar(i, b.main + b.cache, 'usage-day-cache', `${dayText(b.day)} ${COLUMN.cacheRead} ${formatTokens(b.cache)}`)}
            {bar(i, b.main, 'usage-day-main', `${dayText(b.day)} ${formatTokens(b.main)}`)}
          </g>
        ))}
      </svg>
      <figcaption className="usage-dates"><span>{first}</span><span>{last}</span></figcaption>
    </figure>
  );
}

function ModelTable({ tool, data }: { tool: UsageTool; data: UsageDaysResponse }) {
  return (
    <>
      <div className="usage-table-box" role="region" aria-label={TOOL_LABEL[tool]} tabIndex={0}>
        <table className="usage-table">
          <thead>
            <tr>{Object.entries(COLUMN).map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr>
          </thead>
          <tbody>
            {modelRows(data.rows, tool).map(({ model, tokens, costUsd }) => (
              <tr key={model}>
                <th scope="row">{model}</th>
                <td>{formatTokens(tokens.input)}</td>
                <td>{formatTokens(tokens.cacheRead)}</td>
                <td>{formatTokens(tokens.cacheWrite + tokens.cacheWrite1h)}</td>
                <td>{formatTokens(tokens.output)}</td>
                <td>{costUsd === null ? NO_PRICE : `$${costUsd.toFixed(2)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="usage-note">{COST_NOTE}</p>
    </>
  );
}

/** Quota, daily tokens and models of each AI tool. The summary comes from App's one poll; the days are loaded here. */
export default function UsagePage({ summary }: { summary: UsageLoad<UsageSummaryResponse> }) {
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [withCache, setWithCache] = useState(false);
  const days = useUsageDays(range, summary.status !== 'hidden');

  // Days answered while old records were still being read are incomplete: ask again once a summary says the reading is done.
  const behind = days.data?.scan.state === 'reading' && summary.data?.scan.state === 'idle';
  useEffect(() => { if (behind) days.reload(); }, [behind, summary.data, days.reload]);

  if (summary.status === 'hidden' || days.status === 'hidden') return null;
  const title = <h1>{PAGE_TITLE}</h1>;
  if (summary.status === 'loading') return <div className="usage-page"><header className="usage-head">{title}</header></div>;

  const data = days.data;
  const current = summary.data ?? data;
  const tools = current?.tools ?? [];
  const reading = [summary.data, data].find((d) => d?.scan.state === 'reading');
  const series = data ? tools.map(({ tool }) => dayBars(data.rows, tool, data.from, data.days)) : [];
  const max = chartMax(series, withCache);
  return (
    <div className="usage-page">
      <header className="usage-head">
        {title}
        {current && (
          <div className="usage-controls">
            <div className="usage-ranges" role="group" aria-label={RANGE_GROUP}>
              {RANGES.map((n) => (
                <button key={n} type="button" className="usage-btn" aria-pressed={range === n} onClick={() => setRange(n)}>{RANGE_LABEL[n]}</button>
              ))}
            </div>
            <label className="usage-toggle">
              <input type="checkbox" checked={withCache} onChange={(e) => setWithCache(e.target.checked)} />
              {CACHE_TOGGLE}
            </label>
          </div>
        )}
      </header>
      {(summary.status === 'failed' || days.status === 'failed') && (
        <div className="usage-failed" role="alert">
          <span>{LOAD_FAILED}</span>
          <button type="button" className="usage-btn" onClick={() => { summary.reload(); days.reload(); }}>{RETRY}</button>
        </div>
      )}
      {reading && <p className="usage-scan" role="status">{SCAN(reading.scan.filesLeft)}</p>}
      {current && tools.map((usage, i) => (
        <section key={usage.tool} className="usage-tool" aria-label={TOOL_LABEL[usage.tool]}>
          <div className="usage-side">
            <h2>{TOOL_LABEL[usage.tool]}</h2>
            <UsageCard usage={usage} timeZone={current.timezone} link={false} />
          </div>
          <div className="usage-days" aria-busy={days.status === 'loading'}>
            {data && (data.rows.some((row) => row.tool === usage.tool) ? (
              <>
                <DayChart tool={usage.tool} bars={series[i]} max={max} withCache={withCache} />
                <ModelTable tool={usage.tool} data={data} />
              </>
            ) : <p className="usage-empty">{EMPTY_RANGE}</p>)}
          </div>
        </section>
      ))}
    </div>
  );
}
