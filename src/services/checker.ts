import { WORKER_CONFIG } from '../config/index.js';

export interface CheckResult {
  success: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  errorMessage: string | null;
}

/**
 * Perform an HTTP health check on a URL
 */
export async function checkUrl(url: string): Promise<CheckResult> {
  const startTime = Date.now();
  
  try {
    // Validate URL first
    const parsedUrl = new URL(url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return {
        success: false,
        statusCode: null,
        responseTimeMs: 0,
        errorMessage: 'Invalid protocol. Only HTTP and HTTPS supported.',
      };
    }
    
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WORKER_CONFIG.TIMEOUT_MS);
    
    const response = await fetch(url, {
      method: 'HEAD', // Use HEAD to minimize bandwidth
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Heartbeat-Monitor/1.0',
        'Accept': '*/*',
      },
    });
    
    clearTimeout(timeoutId);
    
    const responseTimeMs = Date.now() - startTime;
    
    // Consider 2xx and 3xx as success
    const success = response.status >= 200 && response.status < 400;
    
    return {
      success,
      statusCode: response.status,
      responseTimeMs,
      errorMessage: success ? null : `HTTP ${response.status}: ${response.statusText}`,
    };
  } catch (error) {
    const responseTimeMs = Date.now() - startTime;
    
    let errorMessage: string;
    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        errorMessage = `Timeout after ${WORKER_CONFIG.TIMEOUT_MS}ms`;
      } else if (error.message.includes('ENOTFOUND')) {
        errorMessage = 'DNS lookup failed - domain not found';
      } else if (error.message.includes('ECONNREFUSED')) {
        errorMessage = 'Connection refused - server not accepting connections';
      } else if (error.message.includes('ETIMEDOUT')) {
        errorMessage = 'Connection timed out';
      } else if (error.message.includes('SSL') || error.message.includes('certificate')) {
        errorMessage = 'SSL/TLS certificate error';
      } else {
        errorMessage = error.message;
      }
    } else {
      errorMessage = 'Unknown error';
    }
    
    return {
      success: false,
      statusCode: null,
      responseTimeMs,
      errorMessage,
    };
  }
}

/**
 * Validate a URL format
 */
export function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Sanitize URL for logging (remove credentials)
 */
export function sanitizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    // Remove username/password if present
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}
