import { z } from 'zod';

const envSchema = z.object({
  // Server
  PORT: z.string().default('8080'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Database
  DATABASE_URL: z.string(),

  // Resend (Email)
  RESEND_API_KEY: z.string(),
  RESEND_FROM_EMAIL: z.string().default('alerts@silversprings.ai'),

  // x402 / Blockchain
  PLATFORM_WALLET_ADDRESS: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  PLATFORM_PRIVATE_KEY: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  SKALE_RPC_URL: z.string(),
  SKALE_CHAIN_ID: z.string(),

  // Workers
  WORKER_COUNT: z.string().default('4'),
  MAX_CHECK_TIMEOUT_MS: z.string().default('30000'),
  JOB_LOCK_TIMEOUT_SECONDS: z.string().default('120'),

  // Setup fee
  SETUP_FEE_USDC: z.string().default('1000000'), // $1.00
});

function loadConfig() {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error('Invalid environment variables:', result.error.format());
    throw new Error('Invalid environment configuration');
  }

  return result.data;
}

export const config = loadConfig();

// Base check prices (USDC 6 decimals per check)
export const CHECK_PRICES: Record<number, string> = {
  10: '5000',      // $0.005
  60: '1000',      // $0.001
  300: '500',      // $0.0005 - 5m
  900: '400',      // $0.0004 - 15m
  1800: '300',     // $0.0003 - 30m
  3600: '200',     // $0.0002 - 1h
  21600: '150',    // $0.00015 - 6h
  86400: '100',    // $0.0001 - 24h
};

// Alert costs (USDC 6 decimals per alert)
export const ALERT_COSTS: Record<string, string> = {
  webhook: '10000',  // $0.01
  email: '100000',   // $0.10
};

// Priority multipliers
export const PRIORITY_MULTIPLIERS: Record<string, number> = {
  normal: 1.0,
  high: 2.0,
  urgent: 5.0,
};

// Load-based pricing tiers
export const LOAD_TIERS = [
  { monitors: 0, multiplier: 0.8 },      // Low load: 20% discount
  { monitors: 100, multiplier: 1.0 },    // Baseline
  { monitors: 1000, multiplier: 1.5 },   // High load: 50% premium
  { monitors: 5000, multiplier: 2.0 },   // Critical: 2x
  { monitors: 10000, multiplier: 3.0 },  // Max: 3x
] as const;

// Derived constants
export const PRICING = {
  SETUP_FEE: config.SETUP_FEE_USDC,
  CHECK_PRICES,
  ALERT_COSTS,
  PRIORITY_MULTIPLIERS,
  LOAD_TIERS,
} as const;

// Worker config
export const WORKER_CONFIG = {
  COUNT: parseInt(config.WORKER_COUNT, 10),
  TIMEOUT_MS: parseInt(config.MAX_CHECK_TIMEOUT_MS, 10),
  LOCK_TIMEOUT_SECONDS: parseInt(config.JOB_LOCK_TIMEOUT_SECONDS, 10),
} as const;

// USDC contract on SKALE
export const USDC_CONTRACT = {
  address: '0xE3F5bC951900E1bE19cC525E2675D6192d83f2F6' as const,
  abi: [
    {
      name: 'transfer',
      type: 'function',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'to', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
      outputs: [{ name: '', type: 'bool' }],
    },
  ] as const,
};
