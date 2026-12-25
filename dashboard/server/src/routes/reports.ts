import { Router } from 'express';
import { globalGateViews } from '../services/gateView';
import { ReleaseLadderService } from '../services/releaseLadder';
import { officeSettings } from '../office';

const router = Router();
const service = new ReleaseLadderService(undefined, undefined, undefined, officeSettings.projects);

// Insights › Readiness: per-product release ladder from completion gates.
router.get('/release-ladder', async (_req, res) => {
  try {
    res.json(await globalGateViews.withReportGateReads((readGate) => service.get(readGate)));
  } catch (error) {
    console.error('Failed to build the release ladder:', error);
    res.status(500).json({ error: 'Failed to build the release ladder' });
  }
});

export default router;
