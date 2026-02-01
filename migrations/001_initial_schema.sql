-- Migration: Initial schema for Heartbeat monitoring service
-- Created: 2026-01-30

-- Monitors table: URL monitoring configuration
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  owner_did TEXT NOT NULL,
  url TEXT NOT NULL,
  name TEXT NOT NULL,
  check_interval_seconds INTEGER NOT NULL,
  priority_level TEXT NOT NULL DEFAULT 'normal',
  locked_rate TEXT NOT NULL,                    -- Price locked at creation (USDC 6 decimals per check)
  current_multiplier REAL DEFAULT 1.0,          -- Load multiplier at time of check
  alert_type TEXT NOT NULL,                     -- 'webhook' or 'email'
  alert_endpoint TEXT NOT NULL,                 -- URL or email address
  alert_config JSONB NOT NULL,                  -- {failure_threshold, retry_attempts, retry_backoff_seconds}
  low_balance_alert JSONB,                      -- {enabled, threshold_days, alert_endpoint} - optional
  status TEXT NOT NULL DEFAULT 'active',        -- 'active', 'paused', 'failed', 'depleted'
  credits_remaining TEXT NOT NULL DEFAULT '0',  -- USDC 6 decimals
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  last_check_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  consecutive_failures INTEGER DEFAULT 0,
  total_checks INTEGER DEFAULT 0,
  total_alerts INTEGER DEFAULT 0,
  total_cost TEXT DEFAULT '0'                   -- Total spent in USDC 6 decimals
);

-- Check jobs table: Priority queue for scheduled checks
CREATE TABLE IF NOT EXISTS check_jobs (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  scheduled_at TIMESTAMPTZ NOT NULL,
  priority_score REAL NOT NULL,                 -- Higher = run first
  status TEXT NOT NULL DEFAULT 'pending',       -- 'pending', 'claimed', 'running', 'completed', 'failed'
  claimed_by TEXT,                              -- Worker instance ID
  claimed_at TIMESTAMPTZ,
  retry_attempt INTEGER DEFAULT 0,              -- 0 = first try, 1+ = retries
  cost_at_queue_time TEXT NOT NULL,             -- Price snapshot when job created
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Check results table: History of all URL checks
CREATE TABLE IF NOT EXISTS check_results (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES check_jobs(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL,
  status_code INTEGER,                          -- HTTP status code (null if timeout/error)
  response_time_ms INTEGER NOT NULL,            -- Response time in milliseconds
  success BOOLEAN NOT NULL,
  error_message TEXT,
  retry_attempt INTEGER DEFAULT 0,
  final_attempt BOOLEAN DEFAULT true,           -- false if more retries scheduled
  cost_deducted TEXT NOT NULL,                  -- Amount deducted for this check
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Alerts table: History of sent alerts
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  check_result_id TEXT NOT NULL REFERENCES check_results(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,                     -- 'webhook' or 'email'
  sent_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,                       -- What was sent
  success BOOLEAN NOT NULL,
  response_status TEXT,                         -- HTTP status or 'sent'/'bounced'
  error_message TEXT,
  cost TEXT NOT NULL,                           -- Cost of this alert
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Credit transactions table: All credit purchases and deductions
CREATE TABLE IF NOT EXISTS credit_transactions (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                           -- 'purchase', 'check', 'alert', 'setup', 'low_balance_alert'
  amount TEXT NOT NULL,                         -- Positive = credit, negative = debit (USDC 6 decimals)
  balance_after TEXT NOT NULL,
  description TEXT NOT NULL,
  tx_hash TEXT,                                 -- x402 payment hash (null for deductions)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for query performance
CREATE INDEX IF NOT EXISTS idx_monitors_owner ON monitors(owner_did);
CREATE INDEX IF NOT EXISTS idx_monitors_status ON monitors(status);
CREATE INDEX IF NOT EXISTS idx_check_jobs_monitor ON check_jobs(monitor_id);
CREATE INDEX IF NOT EXISTS idx_check_jobs_status_scheduled ON check_jobs(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_check_jobs_priority ON check_jobs(priority_score DESC, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_check_results_monitor ON check_results(monitor_id);
CREATE INDEX IF NOT EXISTS idx_check_results_checked_at ON check_results(checked_at);
CREATE INDEX IF NOT EXISTS idx_alerts_monitor ON alerts(monitor_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_monitor ON credit_transactions(monitor_id);
