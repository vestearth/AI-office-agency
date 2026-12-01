import React from 'react';
import type { NextActionPreview } from '../../../shared/types';

// The run's recommended next step (status.yaml next_action or the phase's
// current agent). Preview only: the operator opens the app/CLI and sends it.
export function NextActionPreviewCard({ preview, secondary = false, onOpen }: {
  preview: NextActionPreview; secondary?: boolean; onOpen: () => void;
}) {
  return (
    <section className="model-route next-action-card" aria-labelledby="next-action-heading">
      <div className="model-route-body">
        <div className="model-route-summary">
          {!secondary && <span style={{ color: 'var(--accent-cyan)' }}>➜</span>}
          <strong id="next-action-heading">{secondary ? 'Agent handoff' : 'Recommended next action'}</strong>
          {!secondary && <span className="route-pill">RECOMMENDATION</span>}
        </div>
        <div className="model-route-row next-action-target">
          <span>Target role</span><span className="route-value">{preview.targetRole ?? 'No launch target'}</span>
        </div>
        <div className="model-route-reason"><strong>Why</strong><span>{preview.reason}</span></div>
        <button className={secondary ? 'form-button' : 'preview-launch'} type="button" onClick={onOpen}>
          {secondary ? 'Preview agent handoff' : 'Start or open task ↗'}
        </button>
        <div className="model-route-meta"><span>source: {preview.source}</span><span>Run or Open after you confirm</span></div>
      </div>
    </section>
  );
}
