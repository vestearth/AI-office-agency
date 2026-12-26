import { Router, type Request } from 'express';
import type { AiUsageSettings } from '@shared/officeSettings';
import type { UsageService } from '../services/usage/service';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** True for the three spellings of this machine's own address, and nothing else (no range, no hostname). */
export function isLoopback(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}

/**
 * Whether a request comes from the machine that runs the server. Only the socket's address can make it local;
 * X-Forwarded-For is read to refuse (a proxy on this machine forwarding for someone else), never to allow.
 * req.ip is not used and nothing sets Express's `trust proxy`.
 */
export function requestIsLocal(req: { socket: { remoteAddress?: string }; headers: Record<string, unknown> }): boolean {
  if (!isLoopback(req.socket.remoteAddress)) return false;
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded === undefined) return true;
  const items = (Array.isArray(forwarded) ? forwarded : [forwarded]).flatMap((value) => String(value).split(','));
  return items.every((item) => isLoopback(item.trim()));
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

/**
 * True when the Host header names this machine (localhost, 127.0.0.1 or [::1], with or without a port).
 * A web page whose name was re-pointed at 127.0.0.1 (DNS rebinding) reaches the socket as loopback but carries its own name here.
 */
export function hostIsLocal(host: string | undefined): boolean {
  return host !== undefined && LOCAL_HOST.test(host);
}

const DAY_CHOICES = new Map<string, 7 | 30 | 90>([['7', 7], ['30', 30], ['90', 90]]);

export function usageRoutes(deps: {
  settings: AiUsageSettings | null;
  service: () => UsageService;
  local?: (req: Request) => boolean;
}): Router {
  const router = Router();
  const local = deps.local ?? ((req: Request) => requestIsLocal(req) && hostIsLocal(req.headers.host));

  router.use((req, res, next) => {
    if (!deps.settings || deps.settings.tools.length === 0) {
      res.status(404).json({ error: 'not_set_up' });
      return;
    }
    if (!deps.settings.share && !local(req)) {
      res.status(403).json({ error: 'local_only' });
      return;
    }
    next();
  });

  router.get('/summary', async (_req, res) => {
    try {
      res.json(await deps.service().summary());
    } catch (error) {
      console.error('Failed to build the usage summary:', error);
      res.status(500).json({ error: 'failed' });
    }
  });

  router.get('/', async (req, res) => {
    const raw = req.query.days;
    const days = raw === undefined ? 30 : typeof raw === 'string' ? DAY_CHOICES.get(raw) ?? null : null;
    if (days === null) {
      res.status(400).json({ error: 'bad_days' });
      return;
    }
    try {
      res.json(await deps.service().days(days));
    } catch (error) {
      console.error('Failed to build the usage days:', error);
      res.status(500).json({ error: 'failed' });
    }
  });

  return router;
}
