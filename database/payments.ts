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
  opts?: { customerPhone?: string }
) {
  let q = db.collection(COL).orderBy('createdAt', 'desc');
  if (opts?.customerPhone) {
    q = q.where('customerPhone', '==', opts.customerPhone);
  }
  return q.onSnapshot(
    (snap: any) => {
      const items = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as PaymentDoc));
      callback(items);
    },
    (error: any) => {
      console.error('[DB] listenPayments error:', error?.code, error?.message);
    }
  );
}

export async function addPayment(payment: Omit<PaymentDoc, 'id'>) {
  const auth = getAuthInstance();
  const uid = auth?.currentUser?.uid;

  const ref = await db.collection(COL).add({
    ...payment,
    uid: uid || null, // Set UID from Firebase Auth
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

export async function updatePayment(id: string, data: Partial<Omit<PaymentDoc, 'id'>>) {
  await db.collection(COL).doc(id).update(data);
}

