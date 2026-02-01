import { Hono } from 'hono';
import { z } from 'zod';
import { requireX402 } from '../services/x402-payment.js';
import * as db from '../services/db.js';
import * as creditManager from '../services/credit-manager.js';
import type { AddCreditsRequest } from '../types/index.js';

const creditsRouter = new Hono();

const addCreditsSchema = z.object({
  amount: z.string().regex(/^\d+$/).min(1),
});

// Add credits (requires x402 payment)
creditsRouter.post('/', async (c) => {
  const monitorId = c.req.param('id');
  const body = await c.req.json();
  const result = addCreditsSchema.safeParse(body);

  if (!result.success) {
    return c.json({ error: 'Invalid request', details: result.error.format() }, 400);
  }

  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }

  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }

  const amount = result.data.amount;

  // Check for x402 payment header
  const x402Header = c.req.header('x402');
  if (!x402Header) {
    return c.json({
      error: 'Payment Required',
      required_amount: amount,
      currency: 'USDC',
      message: 'Send x402 payment headers to add credits',
    }, 402);
  }

  // Verify payment via middleware
  const { requireX402: verifyX402 } = await import('../services/x402-payment.js');
  const paymentResult = await verifyX402(amount)(c, async () => {});

  if (paymentResult) {
    return paymentResult; // Error response
  }

  const txHash = c.get('payment_tx_hash');

  // Add credits
  const newBalance = await creditManager.addCredits(
    monitorId,
    amount,
    txHash,
    'Credit purchase via x402'
  );

  return c.json({
    success: true,
    monitor_id: monitorId,
    credits_added: amount,
    new_balance: newBalance,
    tx_hash: txHash,
  });
});

// View balance and transaction history
creditsRouter.get('/', async (c) => {
  const monitorId = c.req.param('id');
  const monitor = await db.getMonitor(monitorId);

  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }

  const owner_did = c.req.header('x-did') || 'anonymous';
  if (monitor.owner_did !== owner_did) {
    return c.json({ error: 'Not authorized' }, 403);
  }

  const { balance, transactions } = await creditManager.getCreditBalance(monitorId);

  return c.json({
    monitor_id: monitorId,
    credits_remaining: balance,
    transactions: transactions.map(tx => ({
      id: tx.id,
      type: tx.type,
      amount: tx.amount,
      balance_after: tx.balance_after,
      description: tx.description,
      tx_hash: tx.tx_hash,
      created_at: tx.created_at,
    })),
  });
});

export default creditsRouter;
