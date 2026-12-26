import { Router } from 'express';
import { officeSettings } from '../office';
import { globalGateViews } from '../services/gateView';
import { HomeService, NO_REACH } from '../services/home';
import { globalReviewModel } from '../services/reviewModel';

const router = Router();
const service = new HomeService(globalReviewModel, officeSettings.projects, NO_REACH);

router.get('/', async (_req, res) => {
  try {
    res.json(await globalGateViews.withReportGateReads((readGate) => service.get(readGate)));
  } catch (error) {
    console.error('Failed to build the home view:', error);
    res.status(500).json({ error: 'Failed to build the home view' });
  }
});

export default router;
