import os from 'os';
import path from 'path';
import { Router } from 'express';
import { officeSettings } from '../office';
import { createSignalsService } from '../services/prodSignals';

const router = Router();
const signals = createSignalsService(officeSettings.prodSignalsFile, path.join(os.tmpdir(), 'ai-dev-office-dashboard'));

// Command › Attention › Production signals. ?env=prod (default) | staging; ?refresh=1 bypasses the cache.
router.get('/', async (req, res) => {
  if (!signals) return res.status(404).json({ error: 'Production signals are not set up for this office.' });
  const env = req.query.env === 'staging' ? 'staging' : 'prod';
  try {
    res.json(await signals.get(env, req.query.refresh === '1'));
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('prod signals config')) return res.status(503).json({ error: message });
    console.error('Failed to build production signals:', error);
    res.status(500).json({ error: 'Failed to build production signals' });
  }
});

export default router;
