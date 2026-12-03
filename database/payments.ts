import { db, FieldValue, getAuthInstance } from './firebase';

export interface PaymentDoc {
  id: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  method: string;
  txnId: string;
  status: 'Paid' | 'Pending';
  forMonth: string;
  category?: 'Newspaper';
  paperName?: string;
  screenshotUrl?: string;
  createdAt?: any;
  uid?: string; // Firebase Auth UID for security
}

const COL = 'payments';

export function listenPayments(
  callback: (docs: PaymentDoc[]) => void,
  opts?: { uid?: string }
) {
  let q: any = db.collection(COL);
  // Customers may only read their own payments, and the read rule checks `uid`.
  // A query filtered by any other field (e.g. customerPhone) cannot be proven
  // safe by the rules and is rejected, leaving the list empty — so filter by uid.
  if (opts?.uid) {
    q = q.where('uid', '==', opts.uid);
  }
  return q.onSnapshot(
    (snap: any) => {
      const items = snap.docs
        .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
        // Newest first, sorted here so no composite (uid + createdAt) index is needed.
        .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
      callback(items);
    },
    (error: any) => {
      console.error('[DB] listenPayments error:', error?.code, error?.message);
    }
  );
}

function timestampMs(t: any): number {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return 0;
}

// A payment's `forMonth` is stored in one of two shapes: "2026-12" (bills and
// admin-added payments) or "December 2026" (a customer's own subscription
// checkout). Return both spellings for a "YYYY-MM" key so a single `in` query
// matches either.
function forMonthVariants(monthKey: string): string[] {
  const [y, m] = monthKey.split('-').map(Number);
  const date = new Date(y, Math.max(0, (m || 1) - 1), 1);
  const longName = date.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  return Array.from(new Set([monthKey, longName]));
}

// ── Admin: one month at a time ───────────────────────────────────────────────
// The payments collection grows without bound (one doc per bill per customer per
// month), so the admin no longer reads all of it on every open. The Payments tab
// is month-scoped anyway, so admins watch only the SELECTED month; older months
// load when the admin navigates to them.
export function listenPaymentsForMonth(
  monthKey: string,
  callback: (docs: PaymentDoc[]) => void
) {
  return db.collection(COL)
    .where('forMonth', 'in', forMonthVariants(monthKey))
    .onSnapshot(
      (snap: any) => {
        const items = snap.docs
          .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
          .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
        callback(items);
      },
      (error: any) => {
        console.error('[DB] listenPaymentsForMonth error:', error?.code, error?.message);
      }
    );
}

// ── Admin: change-gated reads of the selected month ──────────────────────────
// A full month still costs one read per payment on every admin open, so the
// admin app shows the device cache instantly and pays only for a cheap COUNT
// (≈1 read per 1,000 docs), re-downloading the month only when it changed.

// One-shot download of a month's payments (billed, one read per payment).
export async function fetchPaymentsForMonth(monthKey: string): Promise<PaymentDoc[]> {
  const snap = await db.collection(COL).where('forMonth', 'in', forMonthVariants(monthKey)).get();
  return snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
    .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
}

// Device cache — NOT billed by Firestore.
export async function fetchPaymentsForMonthFromCache(monthKey: string): Promise<PaymentDoc[]> {
  const snap = await db.collection(COL).where('forMonth', 'in', forMonthVariants(monthKey)).get({ source: 'cache' });
  return snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
    .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
}

// Cheap count of a month's payments. Billed as ~1 read per 1,000 documents.
export async function fetchPaymentsCountForMonth(monthKey: string): Promise<number> {
  const snap = await db.collection(COL).where('forMonth', 'in', forMonthVariants(monthKey)).count().get();
  return (snap.data() as any)?.count ?? 0;
}

// ── Admin: a single customer's full history, on demand ───────────────────────
// Payments are tagged with the customer's phone in whatever shape it was
// registered, so we try the common spellings in one `in` query.
export async function fetchPaymentsForCustomer(phone: string): Promise<PaymentDoc[]> {
  const digits = String(phone).replace(/\D/g, '').slice(-10);
  const variants = Array.from(
    new Set([digits, `+91${digits}`, `91${digits}`, `0${digits}`, String(phone)])
  ).filter(Boolean);
  const snap = await db.collection(COL).where('customerPhone', 'in', variants).get();
  return snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
    .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
}

// ── Change-gated customer reads ──────────────────────────────────────────────
// A customer's payment history can grow without bound, but the app already
// listens to the customer's own `users/{phone}` doc (for bills). We stamp a tiny
// `paymentsChanged` field on that doc whenever a payment is added/updated/
// removed, so the customer app can re-download the payments list ONLY when it
// actually changed — instead of on every open.
async function stampCustomerPayments(phone?: string | null) {
  if (!phone) return;
  try {
    await db.collection('users').doc(phone).set(
      { paymentsChanged: FieldValue.serverTimestamp() },
      { merge: true }
    );
  } catch (e: any) {
    // Non-fatal: the payment write already succeeded; the stamp only affects
    // how soon the customer app notices the change.
    console.warn('[DB] stampCustomerPayments failed:', e?.code || e?.message);
  }
}

async function lookupPaymentPhone(id: string): Promise<string | null> {
  try {
    const snap = await db.collection(COL).doc(id).get();
    return snap.exists ? ((snap.data() as any)?.customerPhone ?? null) : null;
  } catch {
    return null;
  }
}

// One-shot read of a customer's own payments — billed, one read per payment.
// Only call this when the user doc's payments stamp actually changed.
export async function fetchPayments(uid: string): Promise<PaymentDoc[]> {
  const snap = await db.collection(COL).where('uid', '==', uid).get();
  return snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
    .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
}

// Cache read — served from the device, NOT billed by Firestore.
export async function fetchPaymentsFromCache(uid: string): Promise<PaymentDoc[]> {
  const snap = await db.collection(COL).where('uid', '==', uid).get({ source: 'cache' });
  return snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc))
    .sort((a: PaymentDoc, b: PaymentDoc) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
}


// `opts.docId` makes the write idempotent: passing a stable id (e.g. the Razorpay
// payment id) means a retry overwrites the same document instead of duplicating it.
// `opts.uid` sets the owner tag explicitly — admin flows pass the CUSTOMER's uid so
// the payment shows up in the customer's own app (which reads `where uid == self`).
// Without it we fall back to the logged-in user (the normal customer flow).
export async function addPayment(
  payment: Omit<PaymentDoc, 'id'>,
  opts?: { docId?: string; uid?: string }
) {
  const auth = getAuthInstance();
  const uid = opts?.uid || auth?.currentUser?.uid;

  const data = {
    ...payment,
    uid: uid || null, // Set UID from Firebase Auth
    createdAt: FieldValue.serverTimestamp(),
  };

  if (opts?.docId) {
    await db.collection(COL).doc(opts.docId).set(data);
    await stampCustomerPayments(payment.customerPhone);
    return opts.docId;
  }

  const ref = await db.collection(COL).add(data);
  await stampCustomerPayments(payment.customerPhone);
  return ref.id;
}

export async function updatePayment(id: string, data: Partial<Omit<PaymentDoc, 'id'>>) {
  await db.collection(COL).doc(id).update(data);
  // Bump the customer's payments stamp so their app re-downloads the list.
  await stampCustomerPayments(data.customerPhone ?? (await lookupPaymentPhone(id)));
}

export async function deletePayment(id: string) {
  const phone = await lookupPaymentPhone(id);
  await db.collection(COL).doc(id).delete();
  await stampCustomerPayments(phone);
}

