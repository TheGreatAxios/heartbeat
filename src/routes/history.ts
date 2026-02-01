import { Hono } from 'hono';
import { z } from 'zod';
import { requireX402 } from '../services/x402-payment.js';
import * as db from '../services/db.js';
import { config } from '../config/index.js';

const historyRouter = new Hono();

const paginationSchema = z.object({
  limit: z.string().transform(Number).default('100'),
  offset: z.string().transform(Number).default('0'),
});

const HISTORY_VIEW_COST = '10000'; // $0.001 USDC (6 decimals)

// List check results (paid $0.001)
historyRouter.get('/checks', requireX402(HISTORY_VIEW_COST), async (c) => {
  const monitorId = c.req.param('id');
  const monitor = await db.getMonitor(monitorId);

  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }

  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }

  const query = paginationSchema.safeParse(Object.fromEntries(c.req.query()));
  const limit = query.success ? query.data.limit : 100;
  const offset = query.success ? query.data.offset : 0;

  const results = await db.getCheckResults(monitorId, { limit, offset });

  return c.json({
    monitor_id: monitorId,
    checks: results.map(r => ({
      id: r.id,
      checked_at: r.checked_at,
      success: r.success,
      status_code: r.status_code,
      response_time_ms: r.response_time_ms,
      error_message: r.error_message,
      retry_attempt: r.retry_attempt,
      cost_deducted: r.cost_deducted,
    })),
    pagination: {
      limit,
      offset,
      total: results.length,
    },
  });
});

// List alerts (paid $0.001)
historyRouter.get('/alerts', requireX402(HISTORY_VIEW_COST), async (c) => {
  const monitorId = c.req.param('id');
  const monitor = await db.getMonitor(monitorId);

  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }

  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }

  const query = paginationSchema.safeParse(Object.fromEntries(c.req.query()));
  const limit = query.success ? query.data.limit : 100;
  const offset = query.success ? query.data.offset : 0;

  const alerts = await db.getAlerts(monitorId, { limit, offset });

  return c.json({
    monitor_id: monitorId,
    alerts: alerts.map(a => ({
      id: a.id,
      alert_type: a.alert_type,
      sent_at: a.sent_at,
      success: a.success,
      response_status: a.response_status,
      error_message: a.error_message,
      cost: a.cost,
      payload: a.payload,
    })),
    pagination: {
      limit,
      offset,
      total: alerts.length,
    },
  });
});

export default historyRouter;
