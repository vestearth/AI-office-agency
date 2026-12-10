import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReviewSummary, RunDetail } from '../../../shared/types';
import { MonitorView } from './MonitorView';

const taskId = 'TASK-EAR-406';
const run: RunDetail = {
  id: taskId,
  title: 'Backoffice prod release train',
  runPath: `runs/${taskId}`,
  status: 'running',
  currentStep: 'assigned',
  currentAgent: 'devops',
  nextActionPreview: {
    previewOnly: true,
    source: 'phase-current-agent',
    targetRole: 'devops',
    reason: 'The task is assigned to DevOps.',
  },
  artifacts: [],
  timeline: [],
  waitsOn: [{ kind: 'operator_approval' }, { kind: 'prod_run', ref: 'TASK-EAR-402' }],
};

const review: ReviewSummary = {
  taskId, title: run.title, phase: 'assigned',
  verdict: null, inReviewQueue: false, verdictNeedsAttention: false, needsReview: false,
  requiresAction: true, actionKind: 'authorization_required',
  actionReason: 'Gate deploy_production waits for a deploy_production grant.',
  recommendedAction: 'ruby scripts/record-authorization.rb TASK-EAR-406 grant --action deploy_production',
  decisionPending: false, statusUpdatedAt: null, lastReviewedAt: null, confidence: null,
  issueCounts: { error: 0, warning: 0, suggestion: 0 }, riskLevel: 'none',
  latestDecision: null, idle: null, lastTransition: null, debugRounds: 0, debugEntry: null,
  waitsOn: run.waitsOn!, isReleaseTrain: true,
};

function renderMonitor(runDetail: RunDetail, summary: ReviewSummary | null) {
  return renderToStaticMarkup(createElement(MonitorView, {
    loading: true, health: null, healthAccent: '', selectedRunId: taskId,
    runDetail, review: summary, runs: [], reviews: new Map(),
    onSelectRun: () => {}, onDecided: () => {}, onSelectLogFile: () => {},
    runDetailLoading: false, runDetailError: null, selectedLogFile: '', logContent: null, logError: null,
  }));
}

describe('Monitor unblock preview', () => {
  it('puts the operator grant and TASK-EAR-402 dependency ahead of the DevOps handoff', () => {
    const html = renderMonitor(run, review);
    expect(html).toContain('What unblocks this task');
    expect(html).toContain('Operator grant required');
    expect(html).toContain(review.actionReason!);
    expect(html).toContain('Copy the grant command for TASK-EAR-406');
    expect(html).toMatch(/Waiting on production task.*<button[^>]*>TASK-EAR-402<\/button>/);
    expect(html).not.toContain('Waiting for an operator approval');
    expect(html).not.toContain('Recommended next action');
    const grant = html.indexOf('Operator grant required');
    const dependency = html.indexOf('>TASK-EAR-402</button>');
    const handoff = html.indexOf('Agent handoff');
    expect(dependency).toBeGreaterThan(grant);
    expect(handoff).toBeGreaterThan(dependency);
    expect(html.indexOf('devops')).toBeGreaterThan(handoff);
  });

  it('keeps the linked wait visible when the review summary is unavailable', () => {
    const html = renderMonitor(run, null);
    expect(html).toContain('Waiting for an operator approval');
    expect(html).toMatch(/Waiting on production task.*<button[^>]*>TASK-EAR-402<\/button>/);
    expect(html).not.toContain('Operator grant required');
  });

  it('keeps the next-action recommendation when there is no operator action or dependency', () => {
    const html = renderMonitor({ ...run, waitsOn: undefined }, null);
    expect(html).toContain('Recommended next action');
    expect(html).not.toContain('What unblocks this task');
  });
});
