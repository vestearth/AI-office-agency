import { Router } from 'express';
import { officeSettings } from '../office';
import { officeSettingsView } from '../services/officeSettings';

const router = Router();

router.get('/', (_req, res) => {
  res.json(officeSettingsView(officeSettings));
});

export default router;
