import { Hono } from 'hono';
import { z } from 'zod';
import { requireX402 } from '../services/x402-payment.js';
import * as db from '../services/db.js';
import * as creditManager from '../services/credit-manager.js';
import * as queue from '../services/queue.js';
import * as pricing from '../services/pricing.js';
import * as checker from '../services/checker.js';
import { PRICING } from '../config/index.js';
import type { Monitor, CreateMonitorRequest, AlertConfig, LowBalanceAlertConfig } from '../types/index.js';

const monitorsRouter = new Hono();

const createMonitorSchema = z.object({
  url: z.string().url(),
  name: z.string().min(1).max(100),
  check_interval_seconds: z.number().int().refine((val) => Object.keys(PRICING.CHECK_PRICES).map(Number).includes(val), {
    message: 'Invalid check interval',
  }),
  priority_level: z.enum(['normal', 'high', 'urgent']).default('normal'),
  alert_type: z.enum(['webhook', 'email']),
  alert_endpoint: z.string().min(1), // URL for webhook, email for email
  alert_config: z.object({
    failure_threshold: z.number().int().min(1).max(10).default(1),
    retry_attempts: z.number().int().min(0).max(3).default(0),
    retry_backoff_seconds: z.number().int().min(10).max(300).default(30),
  }),
  low_balance_alert: z.object({
    enabled: z.boolean().default(false),
    threshold_days: z.number().int().min(1).max(30).default(2),
    alert_endpoint: z.string().optional(),
  }).optional(),
  initial_credits: z.string().regex(/^\d+$/).min(1), // Minimum 1 check worth
});

const updateMonitorSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  check_interval_seconds: z.number().int().optional(),
  priority_level: z.enum(['normal', 'high', 'urgent']).optional(),
  alert_endpoint: z.string().min(1).optional(),
  alert_config: z.object({
    failure_threshold: z.number().int().min(1).max(10).optional(),
    retry_attempts: z.number().int().min(0).max(3).optional(),
    retry_backoff_seconds: z.number().int().min(10).max(300).optional(),
  }).optional(),
  low_balance_alert: z.object({
    enabled: z.boolean(),
    threshold_days: z.number().int().min(1).max(30).optional(),
    alert_endpoint: z.string().optional(),
  }).optional().nullable(),
});

// Create monitor (requires setup fee + initial credits)
monitorsRouter.post('/', async (c) => {
  const body = await c.req.json();
  const result = createMonitorSchema.safeParse(body);
  
  if (!result.success) {
    return c.json({ error: 'Invalid request', details: result.error.format() }, 400);
  }
  
  const data = result.data;
  const owner_did = c.req.header('x-did') || 'anonymous';
  
  // Validate URL
  if (!checker.isValidUrl(data.url)) {
    return c.json({ error: 'Invalid URL. Only HTTP and HTTPS supported.' }, 400);
  }
  
  // Calculate total required payment
  const setupFee = PRICING.SETUP_FEE;
  const initialCredits = data.initial_credits;
  const totalRequired = (BigInt(setupFee) + BigInt(initialCredits)).toString();
  
  // Check for x402 payment header
  const x402Header = c.req.header('x402');
  if (!x402Header) {
    return c.json({
      error: 'Payment Required',
      required_amount: totalRequired,
      breakdown: {
        setup_fee: setupFee,
        initial_credits: initialCredits,
        total: totalRequired,
      },
      currency: 'USDC',
    }, 402);
  }
  
  // Verify payment
  const { requireX402: verifyX402 } = await import('../services/x402-payment.js');
  const paymentResult = await verifyX402(totalRequired)(c, async () => {});
  
  if (paymentResult) {
    return paymentResult; // Error response
  }
  
  const payment_tx = c.get('payment_tx_hash');
  
  // Calculate locked rate based on current load
  const loadMultiplier = await pricing.getCurrentLoadMultiplier();
  const { final: lockedRate } = pricing.calculateCheckPrice(
    data.check_interval_seconds,
    data.priority_level,
    loadMultiplier
  );
  
  const now = new Date();
  const monitor: Monitor = {
    id: crypto.randomUUID(),
    owner_did,
    url: data.url,
    name: data.name,
    check_interval_seconds: data.check_interval_seconds,
    priority_level: data.priority_level,
    locked_rate: lockedRate,
    current_multiplier: loadMultiplier,
    alert_type: data.alert_type,
    alert_endpoint: data.alert_endpoint,
    alert_config: data.alert_config as AlertConfig,
    low_balance_alert: data.low_balance_alert as LowBalanceAlertConfig | null,
    status: 'active',
    credits_remaining: initialCredits,
    created_at: now,
    updated_at: now,
    last_check_at: null,
    last_success_at: null,
    consecutive_failures: 0,
    total_checks: 0,
    total_alerts: 0,
    total_cost: '0',
  };
  
  await db.createMonitor(monitor);
  
  // Record setup fee transaction
  await creditManager.deductSetupFee(monitor.id, setupFee, payment_tx);
  
  // Schedule first check
  await queue.scheduleImmediateCheck(
    monitor.id,
    monitor.check_interval_seconds,
    monitor.priority_level
  );
  
  return c.json({
    success: true,
    monitor: {
      id: monitor.id,
      name: monitor.name,
      url: monitor.url,
      status: monitor.status,
      locked_rate: monitor.locked_rate,
      credits_remaining: monitor.credits_remaining,
    },
  }, 201);
});

// List my monitors
monitorsRouter.get('/', async (c) => {
  const owner_did = c.req.header('x-did') || 'anonymous';
  const monitors = await db.getMonitorsByOwner(owner_did);
  
  return c.json({
    monitors: monitors.map(m => ({
      id: m.id,
      name: m.name,
      url: m.url,
      status: m.status,
      check_interval_seconds: m.check_interval_seconds,
      priority_level: m.priority_level,
      credits_remaining: m.credits_remaining,
      total_checks: m.total_checks,
      last_check_at: m.last_check_at,
      consecutive_failures: m.consecutive_failures,
    })),
  });
});

// Get monitor details
monitorsRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const monitor = await db.getMonitor(id);
  
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }
  
  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }
  
  // Calculate days remaining
  const daysRemaining = pricing.calculateDaysRemaining(
    monitor.credits_remaining,
    monitor.check_interval_seconds,
    monitor.locked_rate
  );
  
  return c.json({
    monitor: {
      id: monitor.id,
      name: monitor.name,
      url: monitor.url,
      status: monitor.status,
      check_interval_seconds: monitor.check_interval_seconds,
      priority_level: monitor.priority_level,
      locked_rate: monitor.locked_rate,
      alert_type: monitor.alert_type,
      alert_endpoint: monitor.alert_endpoint,
      alert_config: monitor.alert_config,
      low_balance_alert: monitor.low_balance_alert,
      credits_remaining: monitor.credits_remaining,
      days_remaining: daysRemaining,
      total_checks: monitor.total_checks,
      total_alerts: monitor.total_alerts,
      total_cost: monitor.total_cost,
      consecutive_failures: monitor.consecutive_failures,
      last_check_at: monitor.last_check_at,
      last_success_at: monitor.last_success_at,
      created_at: monitor.created_at,
    },
  });
});

// Update monitor
monitorsRouter.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const result = updateMonitorSchema.safeParse(body);
  
  if (!result.success) {
    return c.json({ error: 'Invalid request', details: result.error.format() }, 400);
  }
  
  const monitor = await db.getMonitor(id);
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }
  
  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }
  
  // Build updates
  const updates: Partial<Monitor> = {};
  if (result.data.name) updates.name = result.data.name;
  if (result.data.check_interval_seconds) {
    updates.check_interval_seconds = result.data.check_interval_seconds;
    // Re-lock rate for new interval
    const loadMultiplier = await pricing.getCurrentLoadMultiplier();
    const { final: newRate } = pricing.calculateCheckPrice(
      result.data.check_interval_seconds,
      result.data.priority_level || monitor.priority_level,
      loadMultiplier
    );
    updates.locked_rate = newRate;
  }
  if (result.data.priority_level) updates.priority_level = result.data.priority_level;
  if (result.data.alert_endpoint) updates.alert_endpoint = result.data.alert_endpoint;
  if (result.data.alert_config) {
    updates.alert_config = {
      ...monitor.alert_config,
      ...result.data.alert_config,
    };
  }
  if (result.data.low_balance_alert !== undefined) {
    updates.low_balance_alert = result.data.low_balance_alert;
  }
  
  const updated = await db.updateMonitor(id, updates);
  
  return c.json({
    success: true,
    monitor: {
      id: updated!.id,
      name: updated!.name,
      status: updated!.status,
      locked_rate: updated!.locked_rate,
    },
  });
});

// Delete monitor (credits forfeited)
monitorsRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const monitor = await db.getMonitor(id);
  
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }
  
  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }
  
  const forfeitedCredits = monitor.credits_remaining;
  
  await db.deleteMonitor(id);
  
  return c.json({
    success: true,
    message: 'Monitor deleted',
    forfeited_credits: forfeitedCredits,
  });
});

// Pause monitor
monitorsRouter.post('/:id/pause', async (c) => {
  const id = c.req.param('id');
  const monitor = await db.getMonitor(id);
  
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }
  
  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }
  
  await db.updateMonitor(id, { status: 'paused' });
  
  return c.json({ success: true, status: 'paused' });
});

// Resume monitor
monitorsRouter.post('/:id/resume', async (c) => {
  const id = c.req.param('id');
  const monitor = await db.getMonitor(id);
  
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }
  
  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }
  
  if (BigInt(monitor.credits_remaining) <= 0) {
    return c.json({ error: 'Cannot resume: no credits remaining' }, 400);
  }
  
  await db.updateMonitor(id, { status: 'active' });
  
  // Schedule immediate check
  await queue.scheduleImmediateCheck(
    monitor.id,
    monitor.check_interval_seconds,
    monitor.priority_level
  );
  
  return c.json({ success: true, status: 'active' });
});

export default monitorsRouter;
