import { sql } from 'bun';
import type { CheckJob } from '../types/index.js';
import * as db from './db.js';
import * as pricing from './pricing.js';
import { PRIORITY_MULTIPLIERS } from '../config/index.js';

/**
 * Schedule the next check for a monitor
 */
export async function scheduleNextCheck(
  monitorId: string,
  intervalSeconds: number,
  priorityLevel: string,
  isRetry: boolean = false,
  retryAttempt: number = 0
): Promise<void> {
  const now = new Date();
  
  // For retries, use backoff delay instead of regular interval
  let scheduledAt: Date;
  if (isRetry && retryAttempt > 0) {
    // Get monitor to check retry backoff
    const monitor = await db.getMonitor(monitorId);
    const backoffSeconds = monitor?.alert_config.retry_backoff_seconds || 30;
    scheduledAt = new Date(now.getTime() + backoffSeconds * 1000);
  } else {
    scheduledAt = new Date(now.getTime() + intervalSeconds * 1000);
  }
  
  // Calculate priority score
  // Higher priority level = higher base score
  // Older scheduled time = higher score (to prevent starvation)
  const priorityMultiplier = PRIORITY_MULTIPLIERS[priorityLevel] || 1.0;
  const ageBonus = Math.floor(now.getTime() / 1000); // Seconds since epoch as tiebreaker
  const priorityScore = (priorityMultiplier * 1000) + (ageBonus / 1000000);
  
  // Get current load multiplier for cost calculation
  const loadMultiplier = await pricing.getCurrentLoadMultiplier();
  const { final: costAtQueueTime } = pricing.calculateCheckPrice(intervalSeconds, priorityLevel, loadMultiplier);
  
  const job: CheckJob = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    scheduled_at: scheduledAt,
    priority_score: priorityScore,
    status: 'pending',
    claimed_by: null,
    claimed_at: null,
    retry_attempt: retryAttempt,
    cost_at_queue_time: costAtQueueTime,
    created_at: now,
  };
  
  await db.createCheckJob(job);
}

/**
 * Schedule an immediate check (for urgent priority or manual triggers)
 */
export async function scheduleImmediateCheck(
  monitorId: string,
  intervalSeconds: number,
  priorityLevel: string,
  retryAttempt: number = 0
): Promise<void> {
  const now = new Date();
  
  // High priority score for immediate checks
  const priorityMultiplier = PRIORITY_MULTIPLIERS[priorityLevel] || 1.0;
  const ageBonus = Math.floor(now.getTime() / 1000);
  const priorityScore = (priorityMultiplier * 2000) + (ageBonus / 1000000); // Double base score
  
  const loadMultiplier = await pricing.getCurrentLoadMultiplier();
  const { final: costAtQueueTime } = pricing.calculateCheckPrice(intervalSeconds, priorityLevel, loadMultiplier);
  
  const job: CheckJob = {
    id: crypto.randomUUID(),
    monitor_id: monitorId,
    scheduled_at: now, // Immediate
    priority_score: priorityScore,
    status: 'pending',
    claimed_by: null,
    claimed_at: null,
    retry_attempt: retryAttempt,
    cost_at_queue_time: costAtQueueTime,
    created_at: now,
  };
  
  await db.createCheckJob(job);
}

/**
 * Get the next job for a worker to process
 */
export async function claimJob(workerId: string): Promise<CheckJob | null> {
  return await db.claimNextJob(workerId);
}

/**
 * Mark a job as completed
 */
export async function completeJob(jobId: string): Promise<void> {
  await db.updateJobStatus(jobId, 'completed');
  await db.deleteJob(jobId);
}

/**
 * Mark a job as failed and release it for retry or another worker
 */
export async function failJob(jobId: string, clearClaim: boolean = true): Promise<void> {
  await db.updateJobStatus(jobId, 'failed', { clearClaim });
}

/**
 * Schedule a retry job for a failed check
 */
export async function scheduleRetry(
  monitorId: string,
  intervalSeconds: number,
  priorityLevel: string,
  retryAttempt: number
): Promise<void> {
  if (retryAttempt >= 3) {
    throw new Error('Max retry attempts exceeded');
  }
  
  await scheduleNextCheck(monitorId, intervalSeconds, priorityLevel, true, retryAttempt);
}

/**
 * Initialize queue by scheduling first checks for all active monitors
 * Call this on startup
 */
export async function initializeQueue(): Promise<void> {
  const monitors = await db.getMonitorsByOwner(''); // Get all monitors
  const activeMonitors = monitors.filter(m => m.status === 'active');
  
  console.log(`Initializing queue for ${activeMonitors.length} active monitors...`);
  
  for (const monitor of activeMonitors) {
    // Check if monitor already has pending jobs
    // For now, just schedule one job per monitor
    // In production, you'd want to check for existing jobs first
    if (monitor.credits_remaining !== '0') {
      await scheduleImmediateCheck(
        monitor.id,
        monitor.check_interval_seconds,
        monitor.priority_level
      );
    }
  }
  
  console.log('Queue initialization complete');
}

/**
 * Get queue statistics
 */
export async function getQueueStats(): Promise<{
  pending: number;
  claimed: number;
  running: number;
}> {
  const pending = await sql<{ count: number }[]>`
    SELECT COUNT(*) as count FROM check_jobs WHERE status = 'pending'
  `;
  const claimed = await sql<{ count: number }[]>`
    SELECT COUNT(*) as count FROM check_jobs WHERE status = 'claimed'
  `;
  const running = await sql<{ count: number }[]>`
    SELECT COUNT(*) as count FROM check_jobs WHERE status = 'running'
  `;
  
  return {
    pending: Number(pending[0]?.count ?? 0),
    claimed: Number(claimed[0]?.count ?? 0),
    running: Number(running[0]?.count ?? 0),
  };
}
