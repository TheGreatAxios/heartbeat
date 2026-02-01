import { sql } from 'bun';
import { isMainThread, workerData } from 'worker_threads';
import * as db from './db.js';
import * as queue from './queue.js';
import * as checker from './checker.js';
import * as alerter from './alerter.js';
import * as creditManager from './credit-manager.js';
import * as pricing from './pricing.js';

const workerId = isMainThread ? 'main' : workerData?.workerId || 'unknown';

async function executeJob(jobId: string, monitorId: string, costAtQueueTime: string, retryAttempt: number): Promise<void> {
  console.log(`[${workerId}] Executing job ${jobId} for monitor ${monitorId}`);
  
  // Get monitor details
  const monitor = await db.getMonitor(monitorId);
  if (!monitor) {
    console.error(`[${workerId}] Monitor ${monitorId} not found, deleting job`);
    await db.deleteJob(jobId);
    return;
  }
  
  // Check if monitor is active
  if (monitor.status !== 'active') {
    console.log(`[${workerId}] Monitor ${monitorId} is ${monitor.status}, skipping`);
    await queue.completeJob(jobId);
    return;
  }
  
  // Check credits
  const hasCredits = await creditManager.hasSufficientCredits(monitorId, costAtQueueTime);
  if (!hasCredits) {
    console.log(`[${workerId}] Monitor ${monitorId} has insufficient credits, depleting`);
    await db.updateMonitor(monitorId, { status: 'depleted' });
    await queue.completeJob(jobId);
    return;
  }
  
  // Perform the check
  const checkResult = await checker.checkUrl(monitor.url);
  
  // Deduct credits
  await creditManager.deductCheckCredits(monitorId, costAtQueueTime);
  
  // Record the result
  const resultId = crypto.randomUUID();
  await db.createCheckResult({
    id: resultId,
    monitor_id: monitorId,
    job_id: jobId,
    checked_at: new Date(),
    status_code: checkResult.statusCode,
    response_time_ms: checkResult.responseTimeMs,
    success: checkResult.success,
    error_message: checkResult.errorMessage,
    retry_attempt: retryAttempt,
    final_attempt: true, // Will be updated if retry scheduled
    cost_deducted: costAtQueueTime,
    created_at: new Date(),
  });
  
  // Update monitor stats
  await db.updateMonitor(monitorId, {
    last_check_at: new Date(),
    last_success_at: checkResult.success ? new Date() : monitor.last_success_at,
    consecutive_failures: checkResult.success ? 0 : monitor.consecutive_failures + 1,
  });
  
  if (checkResult.success) {
    // Success - schedule next check
    console.log(`[${workerId}] Check succeeded for ${monitor.url}`);
    await queue.scheduleNextCheck(
      monitorId,
      monitor.check_interval_seconds,
      monitor.priority_level
    );
  } else {
    // Failure - handle retries and alerts
    console.log(`[${workerId}] Check failed for ${monitor.url}: ${checkResult.errorMessage}`);
    
    const updatedMonitor = await db.getMonitor(monitorId);
    if (!updatedMonitor) return;
    
    // Check if we should retry
    if (retryAttempt < updatedMonitor.alert_config.retry_attempts) {
      console.log(`[${workerId}] Scheduling retry ${retryAttempt + 1} for ${monitor.url}`);
      await queue.scheduleRetry(
        monitorId,
        monitor.check_interval_seconds,
        monitor.priority_level,
        retryAttempt + 1
      );
      
      // Update result to show it's not final
      await db.sql`UPDATE check_results SET final_attempt = false WHERE id = ${resultId}`;
    } else {
      // Final attempt - check if we should alert
      if (updatedMonitor.consecutive_failures >= updatedMonitor.alert_config.failure_threshold) {
        console.log(`[${workerId}] Sending alert for ${monitor.url}`);
        
        // Calculate alert cost with current load
        const loadMultiplier = await pricing.getCurrentLoadMultiplier();
        const { final: alertCost } = pricing.calculateAlertCost(updatedMonitor.alert_type, loadMultiplier);
        
        // Check if we have credits for the alert
        const hasAlertCredits = await creditManager.hasSufficientCredits(monitorId, alertCost);
        
        let alertResult;
        if (hasAlertCredits) {
          // Send alert and deduct credits
          alertResult = await alerter.sendAlert(updatedMonitor, checkResult);
          await creditManager.deductAlertCredits(monitorId, alertCost);
        } else {
          // Insufficient credits - log but don't fail
          alertResult = {
            success: false,
            responseStatus: 'skipped',
            errorMessage: 'Insufficient credits for alert',
          };
        }
        
        // Record alert
        await db.createAlert({
          id: crypto.randomUUID(),
          monitor_id: monitorId,
          check_result_id: resultId,
          alert_type: updatedMonitor.alert_type,
          sent_at: new Date(),
          payload: {
            url: monitor.url,
            status_code: checkResult.statusCode,
            error: checkResult.errorMessage,
            consecutive_failures: updatedMonitor.consecutive_failures,
          },
          success: alertResult.success,
          response_status: alertResult.responseStatus,
          error_message: alertResult.errorMessage,
          cost: hasAlertCredits ? alertCost : '0',
          created_at: new Date(),
        });
      }
      
      // Schedule next check
      await queue.scheduleNextCheck(
        monitorId,
        monitor.check_interval_seconds,
        monitor.priority_level
      );
    }
  }
  
  // Complete the job
  await queue.completeJob(jobId);
  
  // Check for low balance (only occasionally to save costs)
  const daysRemaining = pricing.calculateDaysRemaining(
    updatedMonitor?.credits_remaining || '0',
    monitor.check_interval_seconds,
    monitor.locked_rate
  );
  
  if (daysRemaining <= 2 && updatedMonitor?.low_balance_alert?.enabled) {
    // Check if we've sent a low balance alert recently (in last 24 hours)
    const recentAlert = await sql<{ count: number }[]>`
      SELECT COUNT(*) as count FROM alerts 
      WHERE monitor_id = ${monitorId} 
      AND success = true
      AND sent_at > NOW() - INTERVAL '24 hours'
    `;
    
    if (Number(recentAlert[0]?.count || 0) === 0) {
      const loadMultiplier = await pricing.getCurrentLoadMultiplier();
      const { final: alertCost } = pricing.calculateAlertCost(updatedMonitor.alert_type, loadMultiplier);
      
      const hasAlertCredits = await creditManager.hasSufficientCredits(monitorId, alertCost);
      if (hasAlertCredits) {
        await alerter.sendLowBalanceAlert(updatedMonitor, daysRemaining);
        await creditManager.deductLowBalanceAlertCredits(monitorId, alertCost);
      }
    }
  }
}

async function runWorker(): Promise<void> {
  console.log(`[${workerId}] Worker started`);
  
  while (true) {
    try {
      const job = await queue.claimJob(workerId);
      
      if (job) {
        await executeJob(job.id, job.monitor_id, job.cost_at_queue_time, job.retry_attempt);
      } else {
        // No job available, sleep briefly
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    } catch (error) {
      console.error(`[${workerId}] Error in worker loop:`, error);
      await new Promise(resolve => setTimeout(resolve, 5000)); // Sleep longer on error
    }
  }
}

export { runWorker, workerId };
