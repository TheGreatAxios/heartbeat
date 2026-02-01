import type { Context } from 'hono';

export type AlertType = 'webhook' | 'email';
export type PriorityLevel = 'normal' | 'high' | 'urgent';
export type MonitorStatus = 'active' | 'paused' | 'failed' | 'depleted';
export type JobStatus = 'pending' | 'claimed' | 'running' | 'completed' | 'failed';
export type TransactionType = 'purchase' | 'check' | 'alert' | 'setup' | 'low_balance_alert';

export interface Monitor {
  readonly id: string;
  readonly owner_did: string;
  readonly url: string;
  readonly name: string;
  readonly check_interval_seconds: number;
  readonly priority_level: PriorityLevel;
  readonly locked_rate: string;
  readonly current_multiplier: number;
  readonly alert_type: AlertType;
  readonly alert_endpoint: string;
  readonly alert_config: AlertConfig;
  readonly low_balance_alert: LowBalanceAlertConfig | null;
  readonly status: MonitorStatus;
  readonly credits_remaining: string;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly last_check_at: Date | null;
  readonly last_success_at: Date | null;
  readonly consecutive_failures: number;
  readonly total_checks: number;
  readonly total_alerts: number;
  readonly total_cost: string;
}

export interface AlertConfig {
  readonly failure_threshold: number;
  readonly retry_attempts: number;
  readonly retry_backoff_seconds: number;
}

export interface LowBalanceAlertConfig {
  readonly enabled: boolean;
  readonly threshold_days: number;
  readonly alert_endpoint: string;
}

export interface CheckJob {
  readonly id: string;
  readonly monitor_id: string;
  readonly scheduled_at: Date;
  readonly priority_score: number;
  readonly status: JobStatus;
  readonly claimed_by: string | null;
  readonly claimed_at: Date | null;
  readonly retry_attempt: number;
  readonly cost_at_queue_time: string;
  readonly created_at: Date;
}

export interface CheckResult {
  readonly id: string;
  readonly monitor_id: string;
  readonly job_id: string;
  readonly checked_at: Date;
  readonly status_code: number | null;
  readonly response_time_ms: number;
  readonly success: boolean;
  readonly error_message: string | null;
  readonly retry_attempt: number;
  readonly final_attempt: boolean;
  readonly cost_deducted: string;
  readonly created_at: Date;
}

export interface Alert {
  readonly id: string;
  readonly monitor_id: string;
  readonly check_result_id: string;
  readonly alert_type: AlertType;
  readonly sent_at: Date;
  readonly payload: object;
  readonly success: boolean;
  readonly response_status: string;
  readonly error_message: string | null;
  readonly cost: string;
  readonly created_at: Date;
}

export interface CreditTransaction {
  readonly id: string;
  readonly monitor_id: string;
  readonly type: TransactionType;
  readonly amount: string;
  readonly balance_after: string;
  readonly description: string;
  readonly tx_hash: string | null;
  readonly created_at: Date;
}

export interface PricingTier {
  readonly interval_seconds: number;
  readonly base_price: string;
  readonly checks_per_day: number;
}

export interface CurrentPricing {
  readonly active_monitors: number;
  readonly checks_per_minute: number;
  readonly load_multiplier: number;
  readonly tier: string;
  readonly intervals: Record<string, { base: string; current: string; usd: string }>;
  readonly alert_costs: Record<AlertType, { base: string; current: string; usd: string }>;
  readonly priority_multipliers: Record<PriorityLevel, number>;
}

export interface CreateMonitorRequest {
  readonly url: string;
  readonly name: string;
  readonly check_interval_seconds: number;
  readonly priority_level: PriorityLevel;
  readonly alert_type: AlertType;
  readonly alert_endpoint: string;
  readonly alert_config: AlertConfig;
  readonly low_balance_alert?: LowBalanceAlertConfig;
  readonly initial_credits: string;
}

export interface UpdateMonitorRequest {
  readonly name?: string;
  readonly check_interval_seconds?: number;
  readonly priority_level?: PriorityLevel;
  readonly alert_endpoint?: string;
  readonly alert_config?: Partial<AlertConfig>;
  readonly low_balance_alert?: LowBalanceAlertConfig | null;
}

export interface AddCreditsRequest {
  readonly amount: string;
}

export interface X402PaymentHeaders {
  readonly 'x402': string;
  readonly 'x402-signature': string;
  readonly 'x402-timestamp': string;
  readonly 'x402-payer': string;
}

export type X402VerificationResult =
  | { readonly success: true; readonly payer_did: string; readonly amount: string; readonly tx_hash: string }
  | { readonly success: false; readonly error: string };

// Context variables set by middleware
declare module 'hono' {
  interface ContextVariableMap {
    payer_did: string;
    payment_amount: string;
    payment_tx_hash: string;
  }
}
