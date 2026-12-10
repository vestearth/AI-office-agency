import { Router } from 'express';
import { globalReviewModel } from '../services/reviewModel';
import { globalGateViews } from '../services/gateView';
import type { ReviewModelResponse } from '@shared/types';

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const reviews = await globalGateViews.withReportGateReads((readGate) => globalReviewModel.getReviewSummaries(readGate));
    // Phase 2F gate kinds first, in classification order; the existing kinds keep
    // their relative order.
    const priority = {
      gates_unreadable: 0,
      authorization_required: 1,
      completion_held: 2,
      awaiting_review: 3,
      decision_pending: 4,
      workflow_exception: 5,
      artifact_drift: 6,
      check_due: 7,
      stale_work: 8,
    } as const;

    // Action Center items float to the top in operator priority order.
    const sortedReviews = [...reviews].sort((a, b) => {
      if (a.requiresAction !== b.requiresAction) return a.requiresAction ? -1 : 1;
      if (a.actionKind && b.actionKind && a.actionKind !== b.actionKind) {
        return priority[a.actionKind] - priority[b.actionKind];
      }
      return b.taskId.localeCompare(a.taskId);
    });

    const actionCounts: ReviewModelResponse['actionCounts'] = {
      awaiting_review: 0,
      decision_pending: 0,
      workflow_exception: 0,
      artifact_drift: 0,
      gates_unreadable: 0,
      authorization_required: 0,
      completion_held: 0,
      check_due: 0,
      stale_work: 0,
    };
    for (const review of sortedReviews) {
      if (review.actionKind) actionCounts[review.actionKind] += 1;
    }

    const response: ReviewModelResponse = {
      generatedAt: new Date().toISOString(),
      total: sortedReviews.length,
      needsReviewCount: sortedReviews.filter((r) => r.needsReview).length,
      actionCount: sortedReviews.filter((r) => r.requiresAction).length,
      actionCounts,
      reviews: sortedReviews,
    };
    res.json(response);
  } catch (err) {
    console.error('Failed to build review model:', err);
    res.status(500).json({ error: 'Failed to build review model' });
  }
});

export default router;
