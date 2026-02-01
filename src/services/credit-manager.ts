import type { CreditTransaction, Monitor } from '../types/index.js';
import * as db from './db.js';

/**
 * Add credits to a monitor (from x402 payment)
 */
export async function addCredits(
  monitorId: string,
  amount: string,
  txHash: string,
  description: string = 'Credit purchase'
): Promise<string> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const currentBalance = BigInt(monitor.credits_remaining);
  const addedAmount = BigInt(amount);
  const newBalance = currentBalance + addedAmount;
  
  // Create transaction record
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    type: 'purchase',
    amount: amount,
    balance_after: newBalance.toString(),
    description,
    tx_hash: txHash,
    created_at: new Date(),
  };
  
  await db.createCreditTransaction(transaction);
  
  // Update monitor balance
  await db.updateMonitor(monitorId, {
    credits_remaining: newBalance.toString(),
    status: newBalance > 0 && monitor.status === 'depleted' ? 'active' : monitor.status,
  });
  
  return newBalance.toString();
}

/**
 * Deduct credits for a check
 */
export async function deductCheckCredits(
  monitorId: string,
  cost: string
): Promise<string> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const currentBalance = BigInt(monitor.credits_remaining);
  const deductAmount = BigInt(cost);
  
  if (currentBalance < deductAmount) {
    throw new Error('Insufficient credits');
  }
  
  const newBalance = currentBalance - deductAmount;
  const totalCost = BigInt(monitor.total_cost) + deductAmount;
  
  // Create transaction record
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    type: 'check',
    amount: `-${cost}`,
    balance_after: newBalance.toString(),
    description: 'URL check',
    tx_hash: null,
    created_at: new Date(),
  };
  
  await db.createCreditTransaction(transaction);
  
  // Update monitor
  await db.updateMonitor(monitorId, {
    credits_remaining: newBalance.toString(),
    total_checks: monitor.total_checks + 1,
    total_cost: totalCost.toString(),
  });
  
  // If balance depleted, pause monitor
  if (newBalance <= 0) {
    await db.updateMonitor(monitorId, { status: 'depleted' });
  }
  
  return newBalance.toString();
}

/**
 * Deduct credits for an alert
 */
export async function deductAlertCredits(
  monitorId: string,
  cost: string
): Promise<string> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const currentBalance = BigInt(monitor.credits_remaining);
  const deductAmount = BigInt(cost);
  
  if (currentBalance < deductAmount) {
    throw new Error('Insufficient credits for alert');
  }
  
  const newBalance = currentBalance - deductAmount;
  const totalCost = BigInt(monitor.total_cost) + deductAmount;
  
  // Create transaction record
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    type: 'alert',
    amount: `-${cost}`,
    balance_after: newBalance.toString(),
    description: 'Failure alert',
    tx_hash: null,
    created_at: new Date(),
  };
  
  await db.createCreditTransaction(transaction);
  
  // Update monitor
  await db.updateMonitor(monitorId, {
    credits_remaining: newBalance.toString(),
    total_alerts: monitor.total_alerts + 1,
    total_cost: totalCost.toString(),
  });
  
  // If balance depleted, pause monitor
  if (newBalance <= 0) {
    await db.updateMonitor(monitorId, { status: 'depleted' });
  }
  
  return newBalance.toString();
}

/**
 * Deduct credits for low balance alert
 */
export async function deductLowBalanceAlertCredits(
  monitorId: string,
  cost: string
): Promise<string> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const currentBalance = BigInt(monitor.credits_remaining);
  const deductAmount = BigInt(cost);
  
  if (currentBalance < deductAmount) {
    // Don't fail if we can't deduct - just skip the alert
    return currentBalance.toString();
  }
  
  const newBalance = currentBalance - deductAmount;
  const totalCost = BigInt(monitor.total_cost) + deductAmount;
  
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    type: 'low_balance_alert',
    amount: `-${cost}`,
    balance_after: newBalance.toString(),
    description: 'Low balance warning alert',
    tx_hash: null,
    created_at: new Date(),
  };
  
  await db.createCreditTransaction(transaction);
  
  await db.updateMonitor(monitorId, {
    credits_remaining: newBalance.toString(),
    total_cost: totalCost.toString(),
  });
  
  return newBalance.toString();
}

/**
 * Deduct setup fee credits
 */
export async function deductSetupFee(
  monitorId: string,
  setupFee: string,
  txHash: string
): Promise<void> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    type: 'setup',
    amount: `-${setupFee}`,
    balance_after: monitor.credits_remaining,
    description: 'Monitor setup fee',
    tx_hash: txHash,
    created_at: new Date(),
  };
  
  await db.createCreditTransaction(transaction);
}

/**
 * Get credit balance and recent transactions
 */
export async function getCreditBalance(monitorId: string): Promise<{
  balance: string;
  transactions: CreditTransaction[];
}> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    throw new Error('Monitor not found');
  }
  
  const transactions = await db.getCreditTransactions(monitorId);
  
  return {
    balance: monitor.credits_remaining,
    transactions,
  };
}

/**
 * Check if monitor has sufficient credits for a check
 */
export async function hasSufficientCredits(
  monitorId: string,
  requiredAmount: string
): Promise<boolean> {
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) return false;
  
  const balance = BigInt(monitor.credits_remaining);
  const required = BigInt(requiredAmount);
  
  return balance >= required;
}
