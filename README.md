# Heartbeat Monitor

Prepaid URL monitoring and alerting service with dynamic pricing.

## Features

- **Prepaid Credits:** Pay per check with x402 payments
- **Dynamic Pricing:** Prices adjust based on interval, priority, and system load
- **Multi-Channel Alerts:** Webhook or email notifications
- **Priority Queue:** Urgent monitors get checked first
- **Low Balance Alerts:** Get notified before credits run out

## Quick Start

```bash
# Install dependencies
bun install

# Configure environment
cp .env.example .env
# Edit .env with your database, Resend, and blockchain credentials

# Run database migrations
bun run db:migrate

# Start development (API + Workers)
bun run dev
```

The service runs two processes:
- API server on `http://localhost:8080`
- Worker pool (configurable count) processing checks

## API Quick Reference

### Monitors
| Method | Endpoint | Price | Description |
|--------|----------|-------|-------------|
| POST | `/monitors` | $1.00 + credits | Create monitor |
| GET | `/monitors` | Free | List your monitors |
| GET | `/monitors/:id` | Free | View monitor details |
| PATCH | `/monitors/:id` | Free | Update monitor |
| DELETE | `/monitors/:id` | Free | Delete monitor |
| POST | `/monitors/:id/pause` | Free | Pause monitoring |
| POST | `/monitors/:id/resume` | Free | Resume monitoring |

### Credits
| Method | Endpoint | Price | Description |
|--------|----------|-------|-------------|
| POST | `/monitors/:id/credits` | Variable | Add credits |
| GET | `/monitors/:id/credits` | Free | View balance & history |

### History (Paid)
| Method | Endpoint | Price | Description |
|--------|----------|-------|-------------|
| GET | `/monitors/:id/checks` | $0.001 | View check history |
| GET | `/monitors/:id/alerts` | $0.001 | View alert history |

## Pricing

### Per-Check Base Rates

| Interval | Price |
|----------|-------|
| 10s | $0.005 |
| 60s | $0.001 |
| 5m | $0.0005 |
| 15m | $0.0004 |
| 30m | $0.0003 |
| 1h | $0.0002 |
| 6h | $0.00015 |
| 24h | $0.0001 |

### Multipliers
- **Priority:** Normal 1.0x, High 2.0x, Urgent 5.0x
- **Load:** 0-99 monitors: 0.8x, 100-999: 1.0x, 1000+: premium

### Alert Costs
- Webhook: $0.01
- Email: $0.10

## Example: Create a Monitor

```bash
curl -X POST http://localhost:8080/monitors \
  -H "Content-Type: application/json" \
  -H "x-did: did:ethr:0x..." \
  -H "x402: 0x..." \
  -H "x402-signature: 0x..." \
  -H "x402-timestamp: 1234567890" \
  -H "x402-payer: 0x..." \
  -d '{
    "url": "https://api.example.com/health",
    "name": "API Health",
    "check_interval_seconds": 60,
    "priority_level": "normal",
    "alert_type": "webhook",
    "alert_endpoint": "https://myapp.com/webhook",
    "alert_config": {
      "failure_threshold": 2,
      "retry_attempts": 3
    },
    "initial_credits": "1000000"
  }'
```

## Environment Variables

```env
PORT=8080
NODE_ENV=development
DATABASE_URL=postgresql://localhost:5432/heartbeat
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=alerts@silversprings.ai
SKALE_RPC_URL=https://testnet.skalenodes.com/v1/...
SKALE_CHAIN_ID=1564830818
PLATFORM_PRIVATE_KEY=0x...
PLATFORM_WALLET_ADDRESS=0x...
WORKER_COUNT=4
```

See `.env.example` for all options.

## Scripts

```bash
bun run dev           # Start API + Workers with hot reload
bun run dev:api       # API only
bun run dev:worker    # Workers only
bun run build         # Build for production
bun run start         # Start production build
bun run worker        # Run worker pool
bun run lint          # TypeScript type check
bun test              # Run tests
bun run db:migrate    # Run migrations
```

## Documentation

- [AGENTS.md](AGENTS.md) - Complete agent guide with API examples

## Architecture

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│    API       │     │    Queue     │     │   Workers    │
│   Server     │────▶│  (PostgreSQL)│────▶│   (Pool)     │
└──────────────┘     └──────────────┘     └──────┬───────┘
                                                  │
                       ┌──────────────────────────┘
                       ▼
                ┌──────────────┐
                │  URL Checks  │
                │  + Alerts    │
                └──────────────┘
```

## Webhook Payload

When a check fails:

```json
{
  "monitor_id": "uuid",
  "monitor_name": "API Health",
  "monitor_url": "https://api.example.com/health",
  "status": "down",
  "status_code": 503,
  "response_time_ms": 5000,
  "error_message": "HTTP 503: Service Unavailable",
  "consecutive_failures": 3,
  "checked_at": "2026-01-31T12:00:00Z"
}
```

## DID & Discovery

- **DID:** `did:ss:heartbeat`
- **Agent Card:** `/agent-card.json`
- **Health:** `/health`
- **Stats:** `/stats`

## License

MIT
