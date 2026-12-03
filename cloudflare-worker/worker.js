/**
 * Cloudflare Worker — Razorpay order + signature verification.
 *
 * This is the ONLY place your Razorpay secret key is used. It must never be
 * placed inside the app. Deploy this on the free Cloudflare Workers plan:
 *
 *   1. dash.cloudflare.com → Workers & Pages → Create → Create Worker → Deploy
 *   2. "Edit code" → paste this file → Deploy
 *   3. Settings → Variables and Secrets → add two SECRETS:
 *        RAZORPAY_KEY_ID      = rzp_live_xxxxxxxxxxxx
 *        RAZORPAY_KEY_SECRET  = your secret key
 *   4. Copy the worker URL (https://<name>.<subdomain>.workers.dev)
 *      and paste it into the app at  utils/razorpayVerify.ts  (WORKER_URL).
 *
 * Endpoints
 *   POST /create-order  { amount }                          -> { orderId }
 *   POST /verify        { order_id, payment_id, signature }  -> { verified }
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const SUBSCRIPTION_AMOUNT_PAISE = 5000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const { pathname } = new URL(request.url);

    // ── Create a Razorpay order ────────────────────────────────────────────
    if (pathname.endsWith('/create-order')) {
      try {
        const { amount } = await request.json();
        if (amount !== SUBSCRIPTION_AMOUNT_PAISE) {
          return json({ error: 'Invalid amount' }, 400);
        }
        const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
        const res = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
          body: JSON.stringify({
            amount,
            currency: 'INR',
            receipt: `rcpt_${Date.now()}`,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          return json({ error: data?.error?.description || 'Order failed' }, 400);
        }
        return json({ orderId: data.id });
      } catch {
        return json({ error: 'Bad request' }, 400);
      }
    }

    // ── Verify the payment signature ───────────────────────────────────────
    if (pathname.endsWith('/verify')) {
      try {
        const { order_id, payment_id, signature } = await request.json();
        if (
          typeof order_id !== 'string' ||
          typeof payment_id !== 'string' ||
          typeof signature !== 'string' ||
          !/^order_[A-Za-z0-9]+$/.test(order_id) ||
          !/^pay_[A-Za-z0-9]+$/.test(payment_id) ||
          !/^[A-Fa-f0-9]{64}$/.test(signature)
        ) {
          return json({ verified: false }, 200);
        }
        const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, `${order_id}|${payment_id}`);
        let signaturesMatch = expected.length === signature.length;
        for (let i = 0; signaturesMatch && i < expected.length; i += 1) {
          signaturesMatch = expected.charCodeAt(i) === signature.toLowerCase().charCodeAt(i);
        }
        if (!signaturesMatch) return json({ verified: false }, 200);

        // A valid signature must also correspond to a captured ₹50 payment for
        // this exact order, not merely a valid-looking checkout response.
        const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
        const paymentRes = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(payment_id)}`,
          { headers: { Authorization: `Basic ${auth}` } }
        );
        if (!paymentRes.ok) return json({ verified: false }, 200);
        const payment = await paymentRes.json();
        const verified =
          payment.status === 'captured' &&
          payment.order_id === order_id &&
          payment.amount === SUBSCRIPTION_AMOUNT_PAISE &&
          payment.currency === 'INR';
        return json({ verified }, 200);
      } catch {
        return json({ verified: false }, 200);
      }
    }

    return json({ error: 'Not found' }, 404);
  },
};
