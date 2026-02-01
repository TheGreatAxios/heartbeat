import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import monitorsRouter from './routes/monitors.js';
import creditsRouter from './routes/credits.js';
import historyRouter from './routes/history.js';
import * as db from './services/db.js';
import { config, PRICING } from './config/index.js';

const app = new Hono();

// Middleware
app.use('*', cors());
app.use('*', logger());

// Health check
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'heartbeat',
    version: '1.0.0',
    env: config.NODE_ENV,
  });
});

// DID document
app.get('/.well-known/did.json', (c) => {
  return c.json({
    '@context': ['https://www.w3.org/ns/did/v1'],
    id: 'did:ss:heartbeat',
    verificationMethod: [
      {
        id: 'did:ss:heartbeat#keys-1',
        type: 'EcdsaSecp256k1RecoveryMethod2020',
        controller: 'did:ss:heartbeat',
        blockchainAccountId: `${config.PLATFORM_WALLET_ADDRESS}@eip155:${config.SKALE_CHAIN_ID}`,
      },
    ],
    service: [
      {
        id: 'did:ss:heartbeat#agent-card',
        type: 'AgentCard',
        serviceEndpoint: '/agent-card.json',
      },
      {
        id: 'did:ss:heartbeat#monitors',
        type: 'HeartbeatMonitor',
        serviceEndpoint: '/monitors',
      },
    ],
  });
});

// Agent Card (ERC-8004)
app.get('/agent-card.json', (c) => {
  return c.json({
    $schema: 'https://raw.githubusercontent.com/ethereum/ercs/master/assets/erc-8004/agent-card-schema.json',
    name: 'Heartbeat URL Monitor',
    description: 'Prepaid URL monitoring and alerting service. Pay-per-check with dynamic pricing based on load. Webhook and email alerts supported.',
    url: `https://heartbeat.silver-springs.io`,
    version: '1.0.0',
    capabilities: [
      {
        type: 'create_monitor',
        description: 'Create a new URL monitor (requires setup fee + initial credits)',
        pricing: {
          model: 'flat_fee_plus_credits',
          setup_fee: PRICING.SETUP_FEE, // $1.00
          currency: 'USDC',
        },
        endpoints: [
          {
            path: '/monitors',
            method: 'POST',
          },
        ],
      },
      {
        type: 'list_monitors',
        description: 'List all your monitors',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors',
            method: 'GET',
          },
        ],
      },
      {
        type: 'view_monitor',
        description: 'View monitor details including balance and days remaining',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}',
            method: 'GET',
          },
        ],
      },
      {
        type: 'update_monitor',
        description: 'Update monitor configuration',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}',
            method: 'PATCH',
          },
        ],
      },
      {
        type: 'delete_monitor',
        description: 'Delete a monitor (credits forfeited)',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}',
            method: 'DELETE',
          },
        ],
      },
      {
        type: 'pause_monitor',
        description: 'Pause monitoring temporarily',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}/pause',
            method: 'POST',
          },
        ],
      },
      {
        type: 'resume_monitor',
        description: 'Resume monitoring',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}/resume',
            method: 'POST',
          },
        ],
      },
      {
        type: 'add_credits',
        description: 'Add prepaid credits to a monitor (x402 payment required)',
        pricing: {
          model: 'variable_fee',
          currency: 'USDC',
        },
        endpoints: [
          {
            path: '/monitors/{id}/credits',
            method: 'POST',
          },
        ],
      },
      {
        type: 'view_credits',
        description: 'View credit balance and transaction history',
        pricing: {
          model: 'free',
        },
        endpoints: [
          {
            path: '/monitors/{id}/credits',
            method: 'GET',
          },
        ],
      },
      {
        type: 'view_check_history',
        description: 'View check results history',
        pricing: {
          model: 'flat_fee',
          amount: '10000', // $0.001
          currency: 'USDC',
        },
        endpoints: [
          {
            path: '/monitors/{id}/checks',
            method: 'GET',
          },
        ],
      },
      {
        type: 'view_alert_history',
        description: 'View alert history',
        pricing: {
          model: 'flat_fee',
          amount: '10000', // $0.001
          currency: 'USDC',
        },
        endpoints: [
          {
            path: '/monitors/{id}/alerts',
            method: 'GET',
          },
        ],
      },
      {
        type: 'dynamic_check_pricing',
        description: 'Per-check pricing varies by interval, priority, and system load',
        pricing: {
          model: 'usage_based',
          base_prices: {
            '10s': PRICING.CHECK_PRICES[10],   // $0.005
            '60s': PRICING.CHECK_PRICES[60],   // $0.001
            '5m': PRICING.CHECK_PRICES[300],   // $0.0005
            '15m': PRICING.CHECK_PRICES[900],  // $0.0004
            '30m': PRICING.CHECK_PRICES[1800], // $0.0003
            '1h': PRICING.CHECK_PRICES[3600],  // $0.0002
            '6h': PRICING.CHECK_PRICES[21600], // $0.00015
            '24h': PRICING.CHECK_PRICES[86400],// $0.0001
          },
          priority_multipliers: PRICING.PRIORITY_MULTIPLIERS,
          load_tiers: PRICING.LOAD_TIERS,
          alert_costs: PRICING.ALERT_COSTS,
        },
      },
    ],
    payment: {
      type: 'x402',
      required: true,
      address: config.PLATFORM_WALLET_ADDRESS,
      chain_id: parseInt(config.SKALE_CHAIN_ID, 10),
      currency: 'USDC',
    },
    authentication: {
      type: 'did',
      methods: ['did:ethr', 'did:web'],
    },
    documentation: 'https://docs.silver-springs.io/merchants/heartbeat',
  });
});

// Stats endpoint
app.get('/stats', async (c) => {
  const stats = await db.getSystemStats();
  return c.json(stats);
});

// Mount routes
app.route('/monitors', monitorsRouter);
app.route('/monitors/:id/credits', creditsRouter);
app.route('/monitors/:id', historyRouter);

// Error handler
app.onError((err, c) => {
  console.error('Error:', err);
  return c.json({
    error: 'Internal server error',
    message: config.NODE_ENV === 'development' ? err.message : undefined,
  }, 500);
});

// Not found handler
app.notFound((c) => {
  return c.json({ error: 'Not found' }, 404);
});

export default app;
