import type { Context } from 'hono';
import { createPublicClient, http, formatUnits } from 'viem';
import { skaleBaseTestnet } from 'viem/chains';
import { config, PRICING } from '../config/index.js';
import type { X402PaymentHeaders, X402VerificationResult } from '../types/index.js';

const publicClient = createPublicClient({
  chain: skaleBaseTestnet,
  transport: http(config.SKALE_RPC_URL),
});

export function extractX402Headers(headers: Headers): X402PaymentHeaders | null {
  const x402 = headers.get('x402');
  const signature = headers.get('x402-signature');
  const timestamp = headers.get('x402-timestamp');
  const payer = headers.get('x402-payer');

  if (!x402 || !signature || !timestamp || !payer) {
    return null;
  }

  return {
    'x402': x402,
    'x402-signature': signature,
    'x402-timestamp': timestamp,
    'x402-payer': payer,
  };
}

export async function verifyX402Payment(
  headers: Headers,
  requiredAmount: string
): Promise<X402VerificationResult> {
  const paymentHeaders = extractX402Headers(headers);

  if (!paymentHeaders) {
    return { success: false, error: 'Missing x402 payment headers' };
  }

  // Validate timestamp (prevent replay attacks)
  const timestamp = parseInt(paymentHeaders['x402-timestamp'], 10);
  const now = Date.now();
  const fiveMinutes = 5 * 60 * 1000;

  if (Math.abs(now - timestamp) > fiveMinutes) {
    return { success: false, error: 'Payment timestamp expired' };
  }

  // Validate signature format
  if (!paymentHeaders['x402-signature'].startsWith('0x') || 
      paymentHeaders['x402-signature'].length !== 132) {
    return { success: false, error: 'Invalid signature format' };
  }

  // Verify transaction exists on-chain
  const txHash = paymentHeaders['x402'] as `0x${string}`;
  
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
    
    if (!receipt) {
      return { success: false, error: 'Transaction not found' };
    }

    if (receipt.status !== 'success') {
      return { success: false, error: 'Transaction failed' };
    }

    // Parse transaction to verify details
    const tx = await publicClient.getTransaction({ hash: txHash });
    
    if (!tx) {
      return { success: false, error: 'Could not fetch transaction details' };
    }

    // Verify amount matches (account for USDC 6 decimals)
    const txAmount = tx.value ? formatUnits(tx.value, 6) : '0';
    const requiredFormatted = formatUnits(BigInt(requiredAmount), 6);

    if (parseFloat(txAmount) < parseFloat(requiredFormatted)) {
      return { 
        success: false, 
        error: `Insufficient payment. Required: ${requiredFormatted} USDC, Sent: ${txAmount} USDC` 
      };
    }

    // Verify recipient is platform wallet
    if (tx.to?.toLowerCase() !== config.PLATFORM_WALLET_ADDRESS.toLowerCase()) {
      return { success: false, error: 'Payment sent to wrong recipient' };
    }

    return {
      success: true,
      payer_did: `did:ethr:${paymentHeaders['x402-payer']}`,
      amount: requiredAmount,
      tx_hash: txHash,
    };
  } catch (error) {
    console.error('Error verifying x402 payment:', error);
    return { success: false, error: 'Failed to verify payment on-chain' };
  }
}

export function requireX402(requiredAmount: string) {
  return async (c: Context, next: () => Promise<void>) => {
    const result = await verifyX402Payment(c.req.raw.headers, requiredAmount);
    
    if (!result.success) {
      return c.json({
        error: 'Payment Required',
        message: result.error,
        required_amount: requiredAmount,
        currency: 'USDC',
        platform_address: config.PLATFORM_WALLET_ADDRESS,
      }, 402);
    }

    // Store payment info in context for route handlers
    c.set('payer_did', result.payer_did);
    c.set('payment_amount', result.amount);
    c.set('payment_tx_hash', result.tx_hash);
    
    await next();
  };
}
