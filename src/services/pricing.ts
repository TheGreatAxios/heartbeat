import { CHECK_PRICES, ALERT_COSTS, PRIORITY_MULTIPLIERS, LOAD_TIERS, PRICING } from '../config/index.js';
import * as db from './db.js';

export async function getCurrentLoadMultiplier(): Promise<number> {
  const activeCount = await db.getActiveMonitorCount();
  
  // Find the appropriate tier
  for (let i = LOAD_TIERS.length - 1; i >= 0; i--) {
    if (activeCount >= LOAD_TIERS[i].monitors) {
      return LOAD_TIERS[i].multiplier;
    }
  }
  
  return LOAD_TIERS[0].multiplier;
}

export function getLoadTier(activeCount: number): string {
  if (activeCount < 100) return 'low';
  if (activeCount < 1000) return 'baseline';
  if (activeCount < 5000) return 'high';
  if (activeCount < 10000) return 'critical';
  return 'max';
}

export function getPriorityMultiplier(level: string): number {
  return PRIORITY_MULTIPLIERS[level] || 1.0;
}

export function calculateCheckPrice(
  intervalSeconds: number,
  priorityLevel: string,
  loadMultiplier: number
): { base: string; final: string } {
  const basePrice = CHECK_PRICES[intervalSeconds] || CHECK_PRICES[60]; // Default to 60s
  const priorityMult = getPriorityMultiplier(priorityLevel);
  
  const base = BigInt(basePrice);
  const withPriority = (base * BigInt(Math.round(priorityMult * 100))) / BigInt(100);
  const final = (withPriority * BigInt(Math.round(loadMultiplier * 100))) / BigInt(100);
  
  return {
    base: basePrice,
    final: final.toString(),
  };
}

export function calculateAlertCost(alertType: string, loadMultiplier: number): { base: string; final: string } {
  const basePrice = ALERT_COSTS[alertType] || ALERT_COSTS.webhook;
  
  const base = BigInt(basePrice);
  const final = (base * BigInt(Math.round(loadMultiplier * 100))) / BigInt(100);
  
  return {
    base: basePrice,
    final: final.toString(),
  };
}

export function formatUSDC(amount: string): string {
  const value = BigInt(amount);
  const dollars = value / BigInt(1000000);
  const cents = (value % BigInt(1000000)) / BigInt(10000);
  return `$${dollars}.${cents.toString().padStart(2, '0')}`;
}

export function calculateDailyCost(intervalSeconds: number, lockedRate: string): string {
  const checksPerDay = 86400 / intervalSeconds;
  const rate = BigInt(lockedRate);
  const total = rate * BigInt(Math.floor(checksPerDay));
  return total.toString();
}

export function calculateDaysRemaining(credits: string, intervalSeconds: number, lockedRate: string): number {
  if (BigInt(credits) <= 0) return 0;
  
  const dailyCost = BigInt(calculateDailyCost(intervalSeconds, lockedRate));
  if (dailyCost === BigInt(0)) return Infinity;
  
  const days = BigInt(credits) / dailyCost;
  return Number(days);
}

export async function getCurrentPricing(): Promise<{
  active_monitors: number;
  checks_per_minute: number;
  load_multiplier: number;
  tier: string;
  intervals: Record<string, { base: string; current: string; usd: string }>;
  alert_costs: Record<string, { base: string; current: string; usd: string }>;
  priority_multipliers: Record<string, number>;
}> {
  const activeMonitors = await db.getActiveMonitorCount();
  const loadMultiplier = await getCurrentLoadMultiplier();
  const tier = getLoadTier(activeMonitors);
  
  // Calculate checks per minute (rough estimate based on active monitors)
  // This is a simplified calculation - in reality would be more complex
  const checksPerMinute = Math.floor(activeMonitors * 1.5); // Average 1.5 checks/min per monitor
  
  // Build intervals pricing
  const intervals: Record<string, { base: string; current: string; usd: string }> = {};
  for (const [seconds, basePrice] of Object.entries(CHECK_PRICES)) {
    const final = (BigInt(basePrice) * BigInt(Math.round(loadMultiplier * 100))) / BigInt(100);
    intervals[seconds] = {
      base: basePrice,
      current: final.toString(),
      usd: formatUSDC(final.toString()),
    };
  }
  
  // Build alert costs
  const alert_costs: Record<string, { base: string; current: string; usd: string }> = {};
  for (const [type, basePrice] of Object.entries(ALERT_COSTS)) {
    const final = (BigInt(basePrice) * BigInt(Math.round(loadMultiplier * 100))) / BigInt(100);
    alert_costs[type] = {
      base: basePrice,
      current: final.toString(),
      usd: formatUSDC(final.toString()),
    };
  }
  
  return {
    active_monitors: activeMonitors,
    checks_per_minute: checksPerMinute,
    load_multiplier: loadMultiplier,
    tier,
    intervals,
    alert_costs,
    priority_multipliers: PRIORITY_MULTIPLIERS,
  };
}

export function getEstimatedCostForPeriod(
  intervalSeconds: number,
  periodDays: number,
  alertFrequency: number // Alerts per day estimate
): { checks_cost: string; alerts_cost: string; total: string } {
  const checksPerDay = 86400 / intervalSeconds;
  const totalChecks = Math.floor(checksPerDay * periodDays);
  const totalAlerts = Math.floor(alertFrequency * periodDays);
  
  const baseCheckPrice = BigInt(CHECK_PRICES[intervalSeconds] || CHECK_PRICES[60]);
  const baseAlertPrice = BigInt(ALERT_COSTS.webhook);
  
  const checksCost = baseCheckPrice * BigInt(totalChecks);
  const alertsCost = baseAlertPrice * BigInt(totalAlerts);
  const total = checksCost + alertsCost;
  
  return {
    checks_cost: checksCost.toString(),
    alerts_cost: alertsCost.toString(),
    total: total.toString(),
  };
}
