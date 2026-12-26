import { Router } from 'express';
import fs from 'fs/promises';
import { config } from '../config';
import { localOnly } from '../middleware/localOnly';
import { resolveRunDir } from '../pathSecurity';
import { AuthorizationGrants, globalAuthorizationGrants } from '../services/authorizationGrants';
import { ruby, tail } from '../services/officeScripts';
import { globalReviewModel } from '../services/reviewModel';

// Issue #56: grants from the Action Center. A grant authorizes a deploy, so like a
// task step it is accepted only from this machine (localOnly), behind the shared
// token when one is set; services/authorizationGrants.ts decides who it is recorded as.
export interface AuthorizationRouteDeps {
  grants: Pick<AuthorizationGrants, 'view' | 'record'>;
  runsDir: string;
  officeRoot: string;
}

export function authorizationRoutes(deps: AuthorizationRouteDeps): Router {
  const router = Router();
  router.use(localOnly);

  router.use('/:taskId', async (req, res, next) => {
    const dir = resolveRunDir(deps.runsDir, req.params.taskId);
    if (!dir.ok) return res.status(dir.code).json({ error: dir.error });
    try {
      await fs.access(dir.runDir);
    } catch {
      return res.status(404).json({ error: 'Run not found' });
    }
    return next();
  });

  // What the task's gates wait for, and who a grant would be recorded as.
  router.get('/:taskId', async (req, res) => res.json(await deps.grants.view(req.params.taskId)));

  router.post('/:taskId/grant', async (req, res) => {
    const result = await deps.grants.record(req.params.taskId, req.body ?? {});
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    // The grant answers what the task was waiting for: drop its question, hold and check date. The grant is
    // already recorded, so a failure here is logged and the request still succeeds.
    try {
      const cleared = await ruby(deps.officeRoot, 'scripts/record-answer.rb',
        [req.params.taskId, 'granted', '--by', result.actor, '--reason', `Grant ${result.id} recorded from the dashboard`],
        { env: { AI_OFFICE_RUNS_DIR: deps.runsDir } });
      if (cleared.code !== 0) console.error(`record-answer.rb granted ${req.params.taskId} exited ${cleared.code}: ${tail(cleared.stderr || cleared.stdout, 3, 400)}`);
    } catch (error) {
      console.error(`record-answer.rb granted ${req.params.taskId} failed:`, error);
    }
    globalReviewModel.invalidate();
    const { ok: _ok, ...grant } = result;
    return res.status(201).json(grant);
  });

  return router;
}

export default authorizationRoutes({ grants: globalAuthorizationGrants, runsDir: config.runsDir, officeRoot: config.aiOfficeRoot });
