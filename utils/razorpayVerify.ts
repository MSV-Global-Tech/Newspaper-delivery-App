/**
 * utils/razorpayVerify.ts
 *
 * Talks to the small Cloudflare Worker (see cloudflare-worker/worker.js) which
 * holds the Razorpay secret key. The app itself never stores the secret key.
 *
 * The deployed worker URL is configured below (WORKER_URL).
 *    While WORKER_URL is empty the app runs in "legacy" mode: payments are
 *    accepted without signature verification, so nothing breaks before the
 *    worker exists.
 */

export const WORKER_URL = 'https://newspaper.mshivakumar0830.workers.dev';

// Razorpay publishable key (key_id). This key is NOT secret — it is the public
// key that Razorpay's checkout exposes in the browser anyway. The secret key
// lives only on the Cloudflare Worker. Used as the checkout key because a
// customer cannot read settings/app in Firestore (that rule is admin-only).
export const RAZORPAY_KEY_ID = 'rzp_live_SuVsRVG2xaLYv4';

const TIMEOUT_MS = 15000;

async function post(path: string, body: any): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${WORKER_URL.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Ask the worker to create a Razorpay order. Returns the order id. */
export async function createOrder(amountInPaise: number): Promise<string> {
  const data = await post('/create-order', { amount: amountInPaise });
  if (!data?.orderId) throw new Error(data?.error || 'Could not start payment');
  return data.orderId as string;
}

/**
 * Ask the worker to verify the Razorpay signature.
 * When no worker is configured yet we return true (legacy mode) so existing
 * payments keep working until the worker is deployed.
 */
export async function verifyPayment(params: {
  orderId?: string;
  paymentId?: string;
  signature?: string;
}): Promise<boolean> {
  if (!WORKER_URL) return true; // legacy mode — no verification available yet
  if (!params.orderId || !params.paymentId || !params.signature) return false;
  try {
    const data = await post('/verify', {
      order_id: params.orderId,
      payment_id: params.paymentId,
      signature: params.signature,
    });
    return data?.verified === true;
  } catch {
    return false;
  }
}
