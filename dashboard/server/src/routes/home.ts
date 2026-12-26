import { Router } from 'express';
import { config } from '../config';
import { officeSettings } from '../office';
import { globalGateViews } from '../services/gateView';
import { HomeService } from '../services/home';
import { ReachService } from '../services/reach';
import { globalReviewModel } from '../services/reviewModel';

const router = Router();
/** Exported so that a test can replace its lookup instead of reading real clones. */
export const homeReach = new ReachService(config.reposDir);
/** The ids of the tasks with a step in flight; index.ts points it at routes/launch.ts, so this router does not load the launcher. */
export const homeBusy = { taskIds: (): string[] => [] };
const service = new HomeService(
  globalReviewModel, officeSettings.projects, (open) => homeReach.lookup(open), undefined, () => new Set(homeBusy.taskIds()),
);

/** The home view, built fresh: the write routes look their question up in it. */
export const homeView = () => globalGateViews.withReportGateReads((readGate) => service.get(readGate));

/** A view built from a fresh scan: the review model's cache (up to a second old, or a scan in flight) is dropped first, so an answer never targets a question closed outside the dashboard. */
export const freshHomeView = () => { globalReviewModel.invalidate(); return homeView(); };

router.get('/', async (_req, res) => {
  try {
    res.json(await homeView());
  } catch (error) {
    console.error('Failed to build the home view:', error);
    res.status(500).json({ error: 'Failed to build the home view' });
  }
});

export default router;
