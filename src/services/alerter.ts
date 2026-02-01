import { Resend } from 'resend';
import { config, PRICING } from '../config/index.js';
import type { AlertType, Monitor, CheckResult } from '../types/index.js';

const resend = new Resend(config.RESEND_API_KEY);

export interface AlertSendResult {
  success: boolean;
  responseStatus: string;
  errorMessage: string | null;
}

/**
 * Send an alert via webhook
 */
export async function sendWebhookAlert(
  webhookUrl: string,
  monitor: Monitor,
  checkResult: CheckResult
): Promise<AlertSendResult> {
  const payload = {
    monitor_id: monitor.id,
    monitor_name: monitor.name,
    monitor_url: monitor.url,
    status: 'down',
    status_code: checkResult.statusCode,
    response_time_ms: checkResult.responseTimeMs,
    error_message: checkResult.errorMessage,
    consecutive_failures: monitor.consecutive_failures,
    checked_at: new Date().toISOString(),
  };
  
  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Heartbeat-Monitor/1.0',
      },
      body: JSON.stringify(payload),
    });
    
    return {
      success: response.ok,
      responseStatus: response.status.toString(),
      errorMessage: response.ok ? null : `HTTP ${response.status}: ${response.statusText}`,
    };
  } catch (error) {
    return {
      success: false,
      responseStatus: 'error',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Send an alert via email using Resend
 */
export async function sendEmailAlert(
  emailAddress: string,
  monitor: Monitor,
  checkResult: CheckResult
): Promise<AlertSendResult> {
  const subject = `🔴 Alert: ${monitor.name} is down`;
  
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; }
        .header { background: #dc3545; color: white; padding: 20px; border-radius: 8px 8px 0 0; }
        .content { background: #f8f9fa; padding: 20px; border-radius: 0 0 8px 8px; }
        .detail { background: white; padding: 15px; margin: 10px 0; border-radius: 4px; border-left: 4px solid #dc3545; }
        .label { font-weight: 600; color: #666; }
        .value { color: #333; }
        .footer { margin-top: 20px; padding-top: 20px; border-top: 1px solid #dee2e6; font-size: 12px; color: #6c757d; }
      </style>
    </head>
    <body>
      <div class="header">
        <h2>🔴 Service Alert</h2>
      </div>
      <div class="content">
        <p><strong>${monitor.name}</strong> is currently down.</p>
        
        <div class="detail">
          <div><span class="label">URL:</span> <span class="value">${monitor.url}</span></div>
          <div><span class="label">Status Code:</span> <span class="value">${checkResult.statusCode || 'No response'}</span></div>
          <div><span class="label">Response Time:</span> <span class="value">${checkResult.responseTimeMs}ms</span></div>
          <div><span class="label">Consecutive Failures:</span> <span class="value">${monitor.consecutive_failures}</span></div>
          <div><span class="label">Error:</span> <span class="value">${checkResult.errorMessage || 'None'}</span></div>
          <div><span class="label">Time:</span> <span class="value">${new Date().toLocaleString()}</span></div>
        </div>
        
        <div class="footer">
          <p>You're receiving this because you have monitoring enabled for this URL via <a href="https://silversprings.ai">Heartbeat</a>.</p>
          <p>Monitor ID: ${monitor.id}</p>
        </div>
      </div>
    </body>
    </html>
  `;
  
  try {
    const { data, error } = await resend.emails.send({
      from: config.RESEND_FROM_EMAIL,
      to: [emailAddress],
      subject,
      html,
    });
    
    if (error) {
      return {
        success: false,
        responseStatus: 'bounced',
        errorMessage: error.message,
      };
    }
    
    return {
      success: true,
      responseStatus: 'sent',
      errorMessage: null,
    };
  } catch (error) {
    return {
      success: false,
      responseStatus: 'error',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Send an alert based on monitor configuration
 */
export async function sendAlert(
  monitor: Monitor,
  checkResult: CheckResult
): Promise<AlertSendResult> {
  if (monitor.alert_type === 'webhook') {
    return await sendWebhookAlert(monitor.alert_endpoint, monitor, checkResult);
  } else {
    return await sendEmailAlert(monitor.alert_endpoint, monitor, checkResult);
  }
}

/**
 * Send a low balance alert (when credits are running low)
 */
export async function sendLowBalanceAlert(
  monitor: Monitor,
  daysRemaining: number
): Promise<AlertSendResult> {
  if (!monitor.low_balance_alert?.enabled) {
    return { success: true, responseStatus: 'skipped', errorMessage: null };
  }
  
  const threshold = monitor.low_balance_alert.threshold_days;
  if (daysRemaining > threshold) {
    return { success: true, responseStatus: 'skipped', errorMessage: null };
  }
  
  const alertEndpoint = monitor.low_balance_alert.alert_endpoint || monitor.alert_endpoint;
  
  if (monitor.alert_type === 'webhook') {
    const payload = {
      type: 'low_balance_warning',
      monitor_id: monitor.id,
      monitor_name: monitor.name,
      credits_remaining: monitor.credits_remaining,
      days_remaining: daysRemaining,
      threshold_days: threshold,
      message: `Monitor has ${daysRemaining} days of monitoring remaining. Add credits to avoid interruption.`,
      timestamp: new Date().toISOString(),
    };
    
    try {
      const response = await fetch(alertEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      
      return {
        success: response.ok,
        responseStatus: response.status.toString(),
        errorMessage: response.ok ? null : `HTTP ${response.status}`,
      };
    } catch (error) {
      return {
        success: false,
        responseStatus: 'error',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  } else {
    // Email alert
    const subject = `⚠️ Low Balance Warning: ${monitor.name}`;
    const html = `
      <h2>⚠️ Low Balance Warning</h2>
      <p>Your monitor <strong>${monitor.name}</strong> is running low on credits.</p>
      <ul>
        <li>Credits Remaining: ${monitor.credits_remaining}</li>
        <li>Days Remaining: ${daysRemaining}</li>
        <li>Threshold: ${monitor.low_balance_alert.threshold_days} days</li>
      </ul>
      <p>Please add credits to avoid monitoring interruption.</p>
      <p><a href="https://silversprings.ai/monitors/${monitor.id}/credits">Add Credits</a></p>
    `;
    
    try {
      const { data, error } = await resend.emails.send({
        from: config.RESEND_FROM_EMAIL,
        to: [alertEndpoint],
        subject,
        html,
      });
      
      if (error) {
        return { success: false, responseStatus: 'bounced', errorMessage: error.message };
      }
      
      return { success: true, responseStatus: 'sent', errorMessage: null };
    } catch (error) {
      return {
        success: false,
        responseStatus: 'error',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
}

/**
 * Get the cost of an alert based on type
 */
export function getAlertCost(alertType: AlertType): string {
  return alertType === 'webhook' ? PRICING.ALERT_COSTS.webhook : PRICING.ALERT_COSTS.email;
}
