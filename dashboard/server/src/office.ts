import { config } from './config';
import { loadOfficeSettings } from './services/officeSettings';
import type { OfficeSettings } from '@shared/officeSettings';

/** This server's office settings, read once at start. Only routes/* and index.ts import it. */
export const officeSettings: OfficeSettings = loadOfficeSettings(
  config.aiOfficeRoot,
  process.env.DASHBOARD_SETTINGS_FILE?.trim() || undefined,
);
