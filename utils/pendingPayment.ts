/**
 * utils/pendingPayment.ts
 *
 * Durability for subscription payments.
 *
 * The Razorpay checkout finishes inside a WebView, and the app only learns the
 * payment succeeded when that WebView posts a message back. If the screen is
 * closed during Razorpay's "processing" step (for example the user presses the
 * back button), that message is lost and the customer is charged with no
 * subscription recorded.
 *
 * To prevent that, the payment id is written to local storage BEFORE any
 * Firestore write. If the app dies in between, the leftover record is completed
 * automatically the next time the app starts.
 *
 * Completion is safe to run repeatedly: the delivery and the payment use the
 * payment id as their document id, and the bill is only appended when that id
 * is not already present.
 */
import * as SecureStore from 'expo-secure-store';
import { db, FieldValue, getAuthInstance } from '../database/firebase';
import { verifyPayment } from './razorpayVerify';

const KEY = 'pendingSubscriptionPayment';

export type PendingSubscriptionPayment = {
  paymentId: string;
  userPhone: string;
  userName: string;
  userAddress: string;
  paperName: string;
  paperImageSrc: string;
  amount: number;
  forMonth: string;
  paidAt: string;
  createdAt: number;
  // Razorpay order + signature, kept so the payment can be verified (and
  // re-verified on the next app start if the server was unreachable).
  orderId?: string;
  signature?: string;
};

function isPendingPayment(v: unknown): v is PendingSubscriptionPayment {
  if (v == null || typeof v !== 'object') return false;
  const p = v as any;
  return (
    typeof p.paymentId === 'string' &&
    typeof p.userPhone === 'string' &&
    typeof p.paperName === 'string' &&
    typeof p.amount === 'number'
  );
}

export async function getPendingPayment(): Promise<PendingSubscriptionPayment | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPendingPayment(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function savePendingPayment(pending: PendingSubscriptionPayment): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(pending));
  } catch (error) {
    console.error('[PendingPayment] Failed to save pending payment:', error);
  }
}

export async function clearPendingPayment(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {}
}

/**
 * Apply a pending payment to Firestore, then clear it.
 * Returns the completed record, or null when there was nothing to do / it failed
 * (in which case the record is kept and retried on the next app start).
 */
export async function completePendingPayment(): Promise<PendingSubscriptionPayment | null> {
  const pending = await getPendingPayment();
  if (!pending) return null;

  if (!pending.userPhone) {
    await clearPendingPayment();
    return null;
  }

  // Verify the payment before activating anything. When no verification worker
  // is configured this returns true (legacy mode). When it returns false the
  // record is kept and retried on the next app start — nothing is activated.
  const verified = await verifyPayment({
    orderId: pending.orderId,
    paymentId: pending.paymentId,
    signature: pending.signature,
  });
  if (!verified) {
    console.warn('[PendingPayment] Payment not verified; subscription not activated.');
    return null;
  }

  const auth = getAuthInstance();
  const uid = auth?.currentUser?.uid || null;

  const parentRef = db.collection('deliveries').doc(pending.userPhone);
  const deliveryRef = parentRef.collection('newspaper').doc(pending.paymentId);
  const paymentRef = db.collection('payments').doc(pending.paymentId);
  const userRef = db.collection('users').doc(pending.userPhone);

  try {
    // Every write for one subscription goes into a single transaction, so the
    // subscription is saved completely or not at all — never half-saved.
    await db.runTransaction(async (tx: any) => {
      // Read the freshest bills so a concurrent admin edit is not overwritten.
      const userSnap = await tx.get(userRef);
      const existingBills: any[] = userSnap.exists ? (userSnap.data()?.bills || []) : [];

      // Parent delivery marker (carries the owner uid so rules can verify it).
      tx.set(
        parentRef,
        {
          phone: pending.userPhone,
          uid,
          userDetails: {
            name: pending.userName,
            address: pending.userAddress,
            phone: pending.userPhone,
          },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // The delivery itself (id = payment id, so a retry overwrites, not duplicates).
      tx.set(deliveryRef, {
        name: pending.userName,
        phone: pending.userPhone,
        address: pending.userAddress,
        paperName: pending.paperName,
        imageSrc: pending.paperImageSrc,
        time: 'Daily',
        plan: 'Daily',
        startDate: pending.paidAt,
        paymentMethod: 'Razorpay',
        category: 'Newspaper',
        uid,
        createdAt: FieldValue.serverTimestamp(),
      });

      // The money record (id = payment id, so a retry overwrites, not duplicates).
      tx.set(paymentRef, {
        customerName: pending.userName,
        customerPhone: pending.userPhone,
        amount: pending.amount,
        method: 'Razorpay',
        txnId: pending.paymentId,
        status: 'Paid',
        forMonth: pending.forMonth,
        category: 'Newspaper',
        paperName: pending.paperName,
        uid,
        createdAt: FieldValue.serverTimestamp(),
      });

      // Append the bill only when this payment has not been billed already.
      const alreadyBilled = existingBills.some(
        (bill: any) => bill && bill.txnId === pending.paymentId
      );
      if (!alreadyBilled) {
        tx.set(
          userRef,
          {
            bills: [
              ...existingBills,
              {
                id: pending.paymentId,
                month: pending.forMonth,
                date: pending.paidAt,
                totalAmount: pending.amount,
                status: 'Paid',
                paidAt: pending.paidAt,
                items: [
                  {
                    id: pending.paymentId,
                    name: `${pending.paperName} Subscription`,
                    amount: pending.amount,
                  },
                ],
                paperName: pending.paperName,
                paymentMethod: 'Razorpay',
                txnId: pending.paymentId,
              },
            ],
            // Bump the payments change-stamp so the customer app re-downloads
            // its payments list and picks this new payment up.
            paymentsChanged: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    });

    await clearPendingPayment();
    return pending;
  } catch (error) {
    console.error('[PendingPayment] Failed to complete pending payment:', error);
    return null;
  }
}
