import { sql } from 'bun';
import type { Monitor, CheckJob, CheckResult, Alert, CreditTransaction } from '../types/index.js';

// Monitors
export async function createMonitor(monitor: Monitor): Promise<void> {
  await sql`
    INSERT INTO monitors (
      id, owner_did, url, name, check_interval_seconds, priority_level, locked_rate,
      current_multiplier, alert_type, alert_endpoint, alert_config, low_balance_alert,
      status, credits_remaining, created_at, updated_at, consecutive_failures,
      total_checks, total_alerts, total_cost
    ) VALUES (
      ${monitor.id}, ${monitor.owner_did}, ${monitor.url}, ${monitor.name},
      ${monitor.check_interval_seconds}, ${monitor.priority_level}, ${monitor.locked_rate},
      ${monitor.current_multiplier}, ${monitor.alert_type}, ${monitor.alert_endpoint},
      ${JSON.stringify(monitor.alert_config)}, ${monitor.low_balance_alert ? JSON.stringify(monitor.low_balance_alert) : null},
      ${monitor.status}, ${monitor.credits_remaining}, ${monitor.created_at}, ${monitor.updated_at},
      ${monitor.consecutive_failures}, ${monitor.total_checks}, ${monitor.total_alerts}, ${monitor.total_cost}
    )
  `;
}

export async function getMonitor(id: string): Promise<Monitor | null> {
  const rows = await sql<Monitor[]>`SELECT * FROM monitors WHERE id = ${id}`;
  return rows[0] || null;
}

export async function getMonitorsByOwner(owner_did: string): Promise<Monitor[]> {
  return await sql<Monitor[]>`
    SELECT * FROM monitors WHERE owner_did = ${owner_did} ORDER BY created_at DESC
  `;
}

export async function updateMonitor(id: string, updates: Partial<Monitor>): Promise<Monitor | null> {
  const current = await getMonitor(id);
  if (!current) return null;

  const updated: Monitor = { ...current, ...updates, updated_at: new Date() };

  await sql`
    UPDATE monitors SET
      name = ${updated.name},
      check_interval_seconds = ${updated.check_interval_seconds},
      priority_level = ${updated.priority_level},
      alert_endpoint = ${updated.alert_endpoint},
      alert_config = ${JSON.stringify(updated.alert_config)},
      low_balance_alert = ${updated.low_balance_alert ? JSON.stringify(updated.low_balance_alert) : null},
      status = ${updated.status},
      credits_remaining = ${updated.credits_remaining},
      updated_at = ${updated.updated_at},
      last_check_at = ${updated.last_check_at},
      last_success_at = ${updated.last_success_at},
      consecutive_failures = ${updated.consecutive_failures},
      total_checks = ${updated.total_checks},
      total_alerts = ${updated.total_alerts},
      total_cost = ${updated.total_cost}
    WHERE id = ${id}
  `;

  return updated;
}

export async function deleteMonitor(id: string): Promise<void> {
  await sql`DELETE FROM monitors WHERE id = ${id}`;
}

export async function getActiveMonitorCount(): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT COUNT(*) as count FROM monitors WHERE status = 'active'
  `;
  return Number(rows[0]?.count ?? 0);
}

// Check Jobs
export async function createCheckJob(job: CheckJob): Promise<void> {
  await sql`
    INSERT INTO check_jobs (
      id, monitor_id, scheduled_at, priority_score, status,
      claimed_by, claimed_at, retry_attempt, cost_at_queue_time, created_at
    ) VALUES (
      ${job.id}, ${job.monitor_id}, ${job.scheduled_at}, ${job.priority_score},
      ${job.status}, ${job.claimed_by}, ${job.claimed_at}, ${job.retry_attempt},
      ${job.cost_at_queue_time}, ${job.created_at}
    )
  `;
}

export async function claimNextJob(workerId: string): Promise<CheckJob | null> {
  // Use CTE with SKIP LOCKED to atomically claim the next job
  const rows = await sql<CheckJob[]>`
    WITH next_job AS (
      SELECT id
      FROM check_jobs
      WHERE status = 'pending'
        AND scheduled_at <= NOW()
        AND (claimed_by IS NULL OR claimed_at < NOW() - INTERVAL '2 minutes')
      ORDER BY priority_score DESC, scheduled_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE check_jobs
    SET status = 'claimed',
        claimed_by = ${workerId},
        claimed_at = NOW()
    WHERE id IN (SELECT id FROM next_job)
    RETURNING *
  `;
  return rows[0] || null;
}

export async function updateJobStatus(
  id: string,
  status: string,
  options?: { clearClaim?: boolean }
): Promise<void> {
  if (options?.clearClaim) {
    await sql`
      UPDATE check_jobs SET status = ${status}, claimed_by = NULL, claimed_at = NULL
      WHERE id = ${id}
    `;
  } else {
    await sql`UPDATE check_jobs SET status = ${status} WHERE id = ${id}`;
  }
}

export async function deleteJob(id: string): Promise<void> {
  await sql`DELETE FROM check_jobs WHERE id = ${id}`;
}

// Check Results
export async function createCheckResult(result: CheckResult): Promise<void> {
  await sql`
    INSERT INTO check_results (
      id, monitor_id, job_id, checked_at, status_code, response_time_ms,
      success, error_message, retry_attempt, final_attempt, cost_deducted, created_at
    ) VALUES (
      ${result.id}, ${result.monitor_id}, ${result.job_id}, ${result.checked_at},
      ${result.status_code}, ${result.response_time_ms}, ${result.success},
      ${result.error_message}, ${result.retry_attempt}, ${result.final_attempt},
      ${result.cost_deducted}, ${result.created_at}
    )
  `;
}

export async function getCheckResults(
  monitor_id: string,
  options?: { limit?: number; offset?: number }
): Promise<CheckResult[]> {
  const limit = options?.limit ?? 100;
  const offset = options?.offset ?? 0;

  return await sql<CheckResult[]>`
    SELECT * FROM check_results
    WHERE monitor_id = ${monitor_id}
    ORDER BY checked_at DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
}

// Alerts
export async function createAlert(alert: Alert): Promise<void> {
  await sql`
    INSERT INTO alerts (
      id, monitor_id, check_result_id, alert_type, sent_at, payload,
      success, response_status, error_message, cost, created_at
    ) VALUES (
      ${alert.id}, ${alert.monitor_id}, ${alert.check_result_id}, ${alert.alert_type},
      ${alert.sent_at}, ${JSON.stringify(alert.payload)}, ${alert.success},
      ${alert.response_status}, ${alert.error_message}, ${alert.cost}, ${alert.created_at}
    )
  `;
}

export async function getAlerts(
  monitor_id: string,
  options?: { limit?: number; offset?: number }
): Promise<Alert[]> {
  const limit = options?.limit ?? 100;
  const offset = options?.offset ?? 0;

  return await sql<Alert[]>`
    SELECT * FROM alerts
    WHERE monitor_id = ${monitor_id}
    ORDER BY sent_at DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
}

// Credit Transactions
export async function createCreditTransaction(tx: CreditTransaction): Promise<void> {
  await sql`
    INSERT INTO credit_transactions (
      id, monitor_id, type, amount, balance_after, description, tx_hash, created_at
    ) VALUES (
      ${tx.id}, ${tx.monitor_id}, ${tx.type}, ${tx.amount}, ${tx.balance_after},
      ${tx.description}, ${tx.tx_hash}, ${tx.created_at}
    )
  `;
}

export async function getCreditTransactions(monitor_id: string): Promise<CreditTransaction[]> {
  return await sql<CreditTransaction[]>`
    SELECT * FROM credit_transactions
    WHERE monitor_id = ${monitor_id}
    ORDER BY created_at DESC
  `;
}

// Stats
export async function getSystemStats(): Promise<{
  total_monitors: number;
  active_monitors: number;
  total_checks: number;
  total_alerts: number;
  pending_jobs: number;
}> {
  const [monitors, active, checks, alerts, jobs] = await Promise.all([
    sql<{ count: number }[]>`SELECT COUNT(*) as count FROM monitors`,
    sql<{ count: number }[]>`SELECT COUNT(*) as count FROM monitors WHERE status = 'active'`,
    sql<{ count: number }[]>`SELECT COUNT(*) as count FROM check_results`,
    sql<{ count: number }[]>`SELECT COUNT(*) as count FROM alerts`,
    sql<{ count: number }[]>`SELECT COUNT(*) as count FROM check_jobs WHERE status = 'pending'`,
  ]);

  return {
    total_monitors: Number(monitors[0]?.count ?? 0),
    active_monitors: Number(active[0]?.count ?? 0),
    total_checks: Number(checks[0]?.count ?? 0),
    total_alerts: Number(alerts[0]?.count ?? 0),
    pending_jobs: Number(jobs[0]?.count ?? 0),
  };
}
