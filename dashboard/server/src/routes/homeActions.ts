import { Router, type Response } from 'express';
import fs from 'fs/promises';
import { localOnly } from '../middleware/localOnly';
import { resolveRunDir } from '../pathSecurity';
import { globalReviewModel } from '../services/reviewModel';
import { HomeActions, type ActionOutcome, type HomeActionDeps } from '../services/homeActions';
import type { HomeActionResponse } from '@shared/home';

// The home screen's write routes. They record an answer or a hold, or apply a review decision that is
// already recorded; none of them starts an AI step. Every write goes through an office script.
export type { HomeActionDeps };

const WROTE = new Set(['done', 'failed', 'refused']);

export function homeActionRoutes(deps: HomeActionDeps): Router {
  const router = Router();
  const actions = new HomeActions(deps);
  router.use(localOnly);

  const send = <T>(res: Response, outcome: ActionOutcome<T>) => (outcome.ok ? res.json(outcome.body) : res.status(outcome.status).json(outcome.body));

  // The task must exist; an id the runs directory does not hold is a 404, not a 400.
  async function runExists(id: string): Promise<boolean> {
    const dir = resolveRunDir(deps.runsDir, id);
    if (!dir.ok) return false;
    try { await fs.access(dir.runDir); return true; } catch { return false; }
  }

  router.post('/answer', async (req, res) => {
    try {
      const outcome = await actions.answer(req.body ?? {});
      if (outcome.ok && outcome.body.results.some((r) => WROTE.has(r.outcome))) globalReviewModel.invalidate();
      send(res, outcome);
    } catch (error) {
      console.error('Failed to record the answer:', error);
      res.status(500).json({ error: 'Failed to record the answer' });
    }
  });

  const onTask = (run: (id: string, body: Record<string, unknown>) => Promise<ActionOutcome<HomeActionResponse>>) =>
    async (req: { params: { id: string }; body?: unknown }, res: Response) => {
      if (!await runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
      try {
        const outcome = await run(req.params.id, (req.body ?? {}) as Record<string, unknown>);
        if (outcome.ok && outcome.body.results.some((r) => WROTE.has(r.outcome))) globalReviewModel.invalidate();
        return send(res, outcome);
      } catch (error) {
        console.error('Failed to write the task:', error);
        return res.status(500).json({ error: 'Failed to write the task' });
      }
    };

  router.post('/tasks/:id/hold', onTask((id, body) => actions.hold(id, body)));
  router.post('/tasks/:id/release', onTask((id) => actions.release(id)));

  router.post('/tasks/:id/apply-decision', async (req, res) => {
    if (!await runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    try {
      const result = await actions.applyDecision(req.params.id);
      if (result.outcome !== 'busy') globalReviewModel.invalidate();
      return res.json(result);
    } catch (error) {
      console.error('Failed to apply the decision:', error);
      return res.status(500).json({ error: 'Failed to apply the decision' });
    }
  });

  return router;
}
