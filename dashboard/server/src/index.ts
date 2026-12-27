import express from 'express';
import cors from 'cors';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from './config';
import healthRoutes from './routes/health';
import runRoutes from './routes/runs';
import eventRoutes from './routes/events';
import logRoutes from './routes/logs';
import analyticsRoutes from './routes/analytics';
import reviewRoutes from './routes/review';
import decisionRoutes from './routes/decisions';
import identityRoutes from './routes/identity';
import reportRoutes from './routes/reports';
import knowledgeReviewRoutes from './routes/knowledgeReviews';
import launchRoutes, { tasksInFlight } from './routes/launch';
import signalRoutes from './routes/signals';
import authorizationRoutes from './routes/authorizations';
import officeRoutes from './routes/office';
import homeRoutes, { homeBusy, freshHomeView } from './routes/home';
import { homeActionRoutes } from './routes/homeActions';
import { usageRoutes } from './routes/usage';
import { createUsageService } from './services/usage/runtime';
import type { UsageService } from './services/usage/service';
import { officeSettings } from './office';
import { SETTINGS_FILE_NAME, startRefusal } from './services/officeSettings';
import { dayOf, localDay, officeTimeZone, setOfficeTimeZone } from './services/officeTime';
import { resolveGrantor } from './services/authorizationGrants';
import { globalWatcher } from './services/watcher';
import { globalScanner } from './services/runScanner';
import { globalReviewModel } from './services/reviewModel';
import { globalGateViews } from './services/gateView';
import { createAuthMiddleware } from './middleware/auth';

// Settings problems are reported once at start (and in /api/health), not on every import.
officeSettings.problems.forEach((problem) => console.warn(`[office settings] ${problem}`));
if (officeSettings.source) {
  console.log(`[office settings] settings file: ${officeSettings.source}`);
} else if (officeSettings.problems.length === 0) {
  console.log(`[office settings] no settings file (${path.join(config.aiOfficeRoot, SETTINGS_FILE_NAME)}): nothing is set up for this office`);
}
const zone = setOfficeTimeZone(officeSettings.timezone);
console.log(`[office settings] time zone: ${zone}`);
const refusal = startRefusal(officeSettings);
if (refusal) console.warn(`[office settings] ${refusal}`);

const app = express();

app.use(cors({ origin: config.allowedOrigins }));
app.use(express.json());

// Health stays open so uptime probes don't need the token.
app.use('/api/health', healthRoutes);

// Everything below requires the shared token (when DASHBOARD_AUTH_TOKEN is set).
app.use('/api', createAuthMiddleware(config.authToken));
app.use('/api/runs', runRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/review', reviewRoutes);
app.use('/api/decisions', decisionRoutes);
app.use('/api/identity', identityRoutes);
app.use('/api/knowledge-reviews', knowledgeReviewRoutes);
app.use('/api/launch', launchRoutes);
app.use('/api/signals', signalRoutes);
app.use('/api/authorizations', authorizationRoutes);
app.use('/api/office', officeRoutes);
homeBusy.taskIds = tasksInFlight;
app.use('/api/home', homeRoutes);
app.use('/api/home', homeActionRoutes({
  officeRoot: config.aiOfficeRoot,
  runsDir: config.runsDir,
  busy: () => new Set(homeBusy.taskIds()),
  home: freshHomeView,
  today: () => localDay(Date.now()),
  by: async () => (await resolveGrantor(config.aiOfficeRoot)).actor ?? 'operator',
}));
// The usage store and service are built on the first request that needs them, then reused.
let usageService: UsageService | undefined;
app.use('/api/usage', usageRoutes({
  settings: officeSettings.aiUsage,
  service: () => {
    const usage = officeSettings.aiUsage;
    if (!usage) throw new Error('ai_usage is not set up');
    usageService ??= createUsageService({
      home: os.homedir(),
      cacheDir: config.usageCacheDir,
      zone: officeTimeZone(),
      dayOf: (iso) => dayOf(iso),
      tools: usage.tools,
      prices: usage.prices,
      today: () => localDay(Date.now()),
    });
    return usageService;
  },
}));

// Serve the built client same-origin when a build exists. Guarded on the dist
// dir: in dev it hasn't been built, so this is a no-op and the Vite dev server
// (port 3000) serves the app instead.
if (fs.existsSync(config.clientDistDir)) {
  app.use(express.static(config.clientDistDir));
} else {
  console.log(`Client dist dir not found at ${config.clientDistDir} — skipping static serving (dev mode expected).`);
}

// Each SSE client subscribes one 'update' listener; with the persistent
// invalidate listener below, the default cap of 10 would warn under a handful
// of concurrent viewers. Lift it (0 = unlimited).
globalWatcher.setMaxListeners(0);

// Start Watcher and invalidate scan state whenever runs change, so the next
// request (and SSE-driven refresh) reads fresh data.
globalWatcher.on('update', () => {
  globalScanner.invalidate();
  globalReviewModel.invalidate();
});
globalWatcher.start();
// A grant expiring changes no file, so the gate view announces it as a ledger change.
globalGateViews.onGrantExpiry((taskDir) => globalWatcher.queueUpdate('change', path.join(taskDir, 'authorization.yaml')));

app.listen(config.port, () => {
  console.log(`AI Dashboard Server running on http://localhost:${config.port}`);
  console.log(`Watching runs in: ${config.runsDir}`);
  if (!config.authToken) {
    console.warn(
      'WARNING: DASHBOARD_AUTH_TOKEN is not set — API auth is DISABLED. ' +
        'Set it before exposing the dashboard beyond localhost.'
    );
  }
});
