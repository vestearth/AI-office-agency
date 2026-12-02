import React from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import type { GateEvidenceRecord, GateView } from '../../../shared/types';
import { gateTone, safeRunUrl, type GateTone } from './gateDisplay';

const TONE_COLOR: Record<GateTone, string> = {
  resolved: 'var(--status-success)',
  na: 'var(--status-queued)',
  pending: 'var(--status-warning)',
  unresolved: 'var(--status-error)',
};

export function GateEvidenceDetails({
  record, ran, onOpenEvidence,
}: {
  record: GateEvidenceRecord;
  ran: Record<string, string> | null;
  onOpenEvidence?: () => void;
}) {
  const runUrl = safeRunUrl(ran?.url);
  return (
    <div className="gate-evidence">
      <div className="gate-detail"><strong>Recorded basis:</strong> {record.reason || 'Unknown'}</div>
      <div className="gate-detail">
        <strong>Gate recorded by:</strong> {record.actor || 'Unknown'}
        {ran?.by && <> · <strong>Check by:</strong> {ran.by}</>}
      </div>
      {ran?.ref && <div className="gate-detail"><strong>Reference:</strong> {ran.ref}</div>}
      {record.evidenceRefs.length > 0 && (
        <div className="gate-detail">
          <strong>Evidence refs:</strong> {record.evidenceRefs.join(', ')}
          {onOpenEvidence && <button type="button" className="gate-run-link gate-evidence-button" onClick={onOpenEvidence}>Open evidence ledger</button>}
        </div>
      )}
      {runUrl && (
        <a className="gate-run-link" href={runUrl} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={11} /> Open linked reference
        </a>
      )}
    </div>
  );
}

/** Read-only completion gates in Monitor. Grants are recorded from Action Center. */
export function GatesCard({ view, onOpenEvidence, sourceForGate }: {
  view: GateView;
  onOpenEvidence?: () => void;
  sourceForGate?: (name: string) => { label: string; open: () => void } | null;
}) {
  return (
    <div className="card monitor-section-card gates-card">
      <div className="panel-heading">
        <ShieldCheck size={14} /> <span>Completion Gates</span>
        {view.readable && (
          <span className="gates-card-count">{view.summary.resolved}/{view.summary.total} resolved</span>
        )}
      </div>
      {!view.readable ? (
        <div className="gates-card-unreadable" role="alert">
          Gate state unreadable: {view.problem ?? 'unknown problem'}
        </div>
      ) : (
        <>
          {view.ledgerReadable === false && (
            <div className="gates-card-unreadable" role="alert">
              Authorization ledger unreadable: repair authorization.yaml before recording a grant.
            </div>
          )}
          {view.closureApprovedBy && <div className="gate-detail"><strong>Closure approved by:</strong> {view.closureApprovedBy}</div>}
          <ul className="gate-list">
            {view.gates.map((gate) => {
              const color = TONE_COLOR[gateTone(gate)];
              const runUrl = safeRunUrl(gate.ran?.url);
              const hasEvidenceLedger = Boolean(onOpenEvidence && gate.record?.evidenceRefs.length);
              const source = hasEvidenceLedger ? null : sourceForGate?.(gate.name);
              return (
                <li key={gate.name} className="gate-item">
                  <div className="gate-row">
                    <span className="gate-name">{gate.name}</span>
                    <span className="gate-pill" style={{ color, borderColor: color }}>{gate.status}</span>
                  </div>
                  {gate.status === 'pending' ? (
                    <>
                      <div className="gate-detail">
                        {gate.passable && <strong>Next: </strong>}
                        {gate.detail || 'Awaiting a recorded result.'}
                      </div>
                      {gate.pendingReason && <div className="gate-detail"><strong>Gate requirement:</strong> {gate.pendingReason}</div>}
                    </>
                  ) : gate.detail && (!gate.record || !gate.resolved) && <div className="gate-detail">{gate.detail}</div>}
                  {gate.grantValidUntil && <div className="gate-detail">grant valid until {new Date(gate.grantValidUntil).toLocaleString()}</div>}
                  {gate.record ? <GateEvidenceDetails record={gate.record} ran={gate.ran} onOpenEvidence={onOpenEvidence} /> : runUrl && (
                    <a className="gate-run-link" href={runUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink size={11} /> open run
                    </a>
                  )}
                  {source && (
                    <button type="button" className="gate-run-link gate-evidence-button gate-source-button"
                      aria-label={`${source.label} for ${gate.name}`} onClick={source.open}>{source.label}</button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
