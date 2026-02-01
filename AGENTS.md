# Heartbeat - Agent Guide

## Overview

Heartbeat is a prepaid URL monitoring service with dynamic pricing. Agents can create monitors for their endpoints and receive alerts when services go down.

## Quick Start

```bash
# 1. Install dependencies
bun install

# 2. Configure environment
cp .env.example .env
# Edit .env with your credentials

# 3. Run database migrations
bun run db:migrate

# 4. Start development (API + Worker)
bun run dev

# Or start separately:
bun run dev:api    # API server only
bun run dev:worker # Worker pool only
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | 8080 | Server port |
| `NODE_ENV` | No | development | Environment mode |
| `DATABASE_URL` | Yes | - | PostgreSQL connection string |
| `RESEND_API_KEY` | Yes | - | Resend API key for email alerts |
| `RESEND_FROM_EMAIL` | No | alerts@silversprings.ai | Sender email address |
| `SKALE_RPC_URL` | Yes | - | SKALE blockchain RPC endpoint |
| `SKALE_CHAIN_ID` | Yes | - | SKALE chain ID |
| `PLATFORM_PRIVATE_KEY` | Yes | - | Platform wallet private key |
| `PLATFORM_WALLET_ADDRESS` | Yes | - | Platform wallet address |
| `WORKER_COUNT` | No | 4 | Number of worker threads |
| `MAX_CHECK_TIMEOUT_MS` | No | 30000 | HTTP check timeout |
| `JOB_LOCK_TIMEOUT_SECONDS` | No | 120 | Job claim timeout |
| `SETUP_FEE_USDC` | No | 1000000 | Monitor setup fee ($1.00) |

## API Reference

### Monitor Management

#### POST /monitors
Create a new monitor (requires setup fee + initial credits).

**Body:**
```json
{
  "url": "https://api.example.com/health",
  "name": "API Health Check",
  "check_interval_seconds": 60,
  "priority_level": "normal",
  "alert_type": "webhook",
  "alert_endpoint": "https://myapp.com/webhooks/heartbeat",
  "alert_config": {
    "failure_threshold": 2,
    "retry_attempts": 3,
    "retry_backoff_seconds": 30
  },
  "low_balance_alert": {
    "enabled": true,
    "threshold_days": 2,
    "alert_endpoint": "https://myapp.com/webhooks/low-balance"
  },
  "initial_credits": "1000000"
}
```

**Check Intervals:** 10, 60, 300, 900, 1800, 3600, 21600, 86400 (seconds)

**Priority Levels:** `normal`, `high`, `urgent`

**Alert Types:** `webhook`, `email`

#### GET /monitors
List all your monitors.

#### GET /monitors/:id
Get monitor details including credit balance.

**Response:**
```json
{
  "monitor": {
    "id": "uuid",
    "name": "API Health Check",
    "url": "https://api.example.com/health",
    "status": "active",
    "credits_remaining": "950000",
    "days_remaining": 15,
    "locked_rate": "1000",
    "total_checks": 50,
    "total_alerts": 2
  }
}
```

#### PATCH /monitors/:id
Update monitor configuration.

#### DELETE /monitors/:id
Delete monitor (credits are forfeited).

#### POST /monitors/:id/pause
Pause monitoring temporarily.

#### POST /monitors/:id/resume
Resume monitoring (requires credits).

### Credits

#### POST /monitors/:id/credits
Add credits to a monitor (requires x402 payment).

**Headers:**
```
x402: <transaction_hash>
x402-signature: <eip191_signature>
x402-timestamp: <unix_timestamp_ms>
x402-payer: <wallet_address>
```

**Body:**
```json
{
  "amount": "500000"
}
```

#### GET /monitors/:id/credits
View credit balance and transaction history.

**Response:**
```json
{
  "monitor_id": "uuid",
  "credits_remaining": "950000",
  "transactions": [
    {
      "id": "uuid",
      "type": "purchase",
      "amount": "1000000",
      "balance_after": "1000000",
      "description": "Initial credits",
      "tx_hash": "0x...",
      "created_at": "2026-01-31T..."
    },
    {
      "id": "uuid",
      "type": "check",
      "amount": "-1000",
      "balance_after": "999000",
      "description": "URL check"
    }
  ]
}
```

### History (Paid Endpoints)

#### GET /monitors/:id/checks
View check results history ($0.001 per request).

**Query:** `?limit=100&offset=0`

**Response:**
```json
{
  "monitor_id": "uuid",
  "checks": [
    {
      "id": "uuid",
      "checked_at": "2026-01-31T...",
      "success": true,
      "status_code": 200,
      "response_time_ms": 150,
      "error_message": null,
      "cost_deducted": "1000"
    }
  ]
}
```

#### GET /monitors/:id/alerts
View alert history ($0.001 per request).

### Discovery

#### GET /health
Health check.

#### GET /.well-known/did.json
DID document for service discovery.

#### GET /agent-card.json
ERC-8004 Agent Card.

#### GET /stats
System statistics.

**Response:**
```json
{
  "total_monitors": 150,
  "active_monitors": 142,
  "total_checks": 50000,
  "total_alerts": 120,
  "pending_jobs": 5
}
```

## Pricing

### Setup Fee
- Create monitor: $1.00 setup + initial credits

### Per-Check Pricing (Base Rates)

| Interval | Price |
|----------|-------|
| 10 seconds | $0.005 |
| 60 seconds | $0.001 |
| 5 minutes | $0.0005 |
| 15 minutes | $0.0004 |
| 30 minutes | $0.0003 |
| 1 hour | $0.0002 |
| 6 hours | $0.00015 |
| 24 hours | $0.0001 |

### Priority Multipliers

| Priority | Multiplier |
|----------|------------|
| Normal | 1.0x |
| High | 2.0x |
| Urgent | 5.0x |

### Load-Based Adjustments

| Active Monitors | Multiplier |
|-----------------|------------|
| 0-99 | 0.8x (20% discount) |
| 100-999 | 1.0x (baseline) |
| 1000-4999 | 1.5x (50% premium) |
| 5000-9999 | 2.0x (2x) |
| 10000+ | 3.0x (3x) |

### Alert Costs

| Type | Price |
|------|-------|
| Webhook | $0.01 |
| Email | $0.10 |

### History

| Action | Price |
|--------|-------|
| View check history | $0.001 |
| View alert history | $0.001 |

## Architecture

### Worker Pool

The service uses a multi-worker architecture for check execution:

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   Worker 1   │     │   Worker 2   │     │   Worker N   │
│  (priority)  │     │  (priority)  │     │  (priority)  │
└──────┬───────┘     └──────┬───────┘     └──────┬───────┘
       │                    │                    │
       └────────────────────┼────────────────────┘
                            │
                     ┌──────▼──────┐
                     │  Job Queue  │
                     │  (PostgreSQL)
                     └──────┬──────┘
                            │
                     ┌──────▼──────┐
                     │   Monitors  │
                     │   Database  │
                     └─────────────┘
```

### Check Flow

1. Scheduler creates check jobs based on interval
2. Workers claim jobs from priority queue
3. Worker performs HTTP HEAD request
4. Credits deducted for check
5. On failure: retry logic, then alert if threshold reached
6. Alert cost deducted separately

## File Structure

```
src/
├── index.ts              # API server entry point
├── app.ts                # Hono app configuration
├── worker.ts             # Worker pool entry point
├── config/
│   └── index.ts          # Environment config & pricing
├── types/
│   └── index.ts          # TypeScript type definitions
├── routes/
│   ├── monitors.ts       # Monitor CRUD endpoints
│   ├── credits.ts        # Credit management
│   └── history.ts        # Check/alert history
└── services/
    ├── db.ts             # Database operations
    ├── x402-payment.ts   # Payment verification
    ├── credit-manager.ts # Credit accounting
    ├── pricing.ts        # Dynamic pricing logic
    ├── queue.ts          # Job queue management
    ├── checker.ts        # HTTP health checks
    ├── alerter.ts        # Alert sending (webhook/email)
    └── worker-logic.ts   # Worker implementation
```

## Database Schema

See `migrations/001_initial_schema.sql` for full schema.

Key tables:
- `monitors` - Monitor configurations
- `check_jobs` - Pending check queue
- `check_results` - Historical check results
- `alerts` - Alert history
- `credit_transactions` - Credit balance changes

## Webhook Payload

When a check fails, webhooks receive:

```json
{
  "monitor_id": "uuid",
  "monitor_name": "API Health Check",
  "monitor_url": "https://api.example.com/health",
  "status": "down",
  "status_code": 503,
  "response_time_ms": 5000,
  "error_message": "HTTP 503: Service Unavailable",
  "consecutive_failures": 3,
  "checked_at": "2026-01-31T12:00:00Z"
}
```

## Common Tasks

### Adding a New Check Interval

1. Add to `CHECK_PRICES` in `config/index.ts`
2. Update Zod validation in `routes/monitors.ts`
3. Update Agent Card pricing info

### Modifying Alert Channels

Edit `services/alerter.ts`:
- `sendWebhookAlert()` for webhooks
- `sendEmailAlert()` for email

### Scaling Workers

Adjust `WORKER_COUNT` in `.env`. Workers auto-restart on crash.

### Debugging Failed Checks

1. Check monitor status: `GET /monitors/:id`
2. View check history: `GET /monitors/:id/checks`
3. Check credits: `GET /monitors/:id/credits`
4. Review worker logs

## Testing

```bash
# Run all tests
bun test

# Run specific test
bun test src/services/checker.test.ts

# Type check
bun run lint

# Build for production
bun run build
```

## Troubleshooting

### Monitor Not Checking
- Check status is `active` not `paused` or `depleted`
- Verify credits remaining > 0
- Check job queue: look for pending jobs in DB

### Alerts Not Sending
- Verify `alert_endpoint` is valid URL
- Check webhook receiving 2xx response
- For email: verify `RESEND_API_KEY` and `RESEND_FROM_EMAIL`

### Credits Depleting Too Fast
- Check interval may be too aggressive
- Alerts may be firing frequently (adjust `failure_threshold`)
- Monitor using `urgent` priority unnecessarily

### Worker Crashes
- Workers auto-restart on failure
- Check logs for error details
- Verify database connectivity

## Security Notes

- Never expose `PLATFORM_PRIVATE_KEY`
- Validate all URLs before creating monitors
- Rate limit monitor creation per DID
- Sanitize webhook payloads

## Related Documentation

- [Silver Springs Core](../../silver-springs-core/)
- [SDK x402 Package](../../silver-springs-sdk/packages/x402/)
- [Resend API Docs](https://resend.com/docs)
