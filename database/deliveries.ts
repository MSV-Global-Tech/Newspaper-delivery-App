/**
 * database/deliveries.ts
 * All Firestore operations for the 'deliveries' collection.
 * Restructured to use Sub-collections (documents) inside the user's document.
 */
import { db, FieldValue } from './firebase';
import { getAuthInstance } from './firebase';

export interface DeliveryDoc {
  id: string;
  name: string;
  phone?: string;
  address: string;
  paperName: string;
  imageSrc: string;
  status: 'Pending' | 'Delivered';
  time: string;
  priceDay?: number;
  priceMonth?: number;
  plan?: string;
  startDate?: string;
  days?: string[];
  paymentMethod?: string;
  category?: 'Newspaper';
  quantity?: number;
  homeImageUri?: string;
  location?: { lat: number; lng: number };
  createdAt?: any;
  uid?: string; // Firebase Auth UID for security
}

const COL = 'deliveries';

export async function seedDeliveries() {
  return;
}

// ── Real-time listener ───────────────────────────────────────────────────────
export function listenDeliveries(callback: (docs: DeliveryDoc[]) => void) {
  let newsDocs: DeliveryDoc[] = [];

  const emit = () => {
    callback(newsDocs);
  };

  const unsubNews = db.collectionGroup('newspaper').onSnapshot((snap: any) => {
    newsDocs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
    emit();
  }, (error: any) => console.error('[DB] listenDeliveries (newspaper) error:', error?.message));

  // Return a single unsubscribe function that cleans up all listeners
  return () => {
    unsubNews();
  };
}

// ── Add a new subscription delivery ─────────────────────────────────────────
export async function addDelivery(delivery: Omit<DeliveryDoc, 'id'>) {
  const phone = delivery.phone;
  if (!phone) {
    console.error("Cannot add delivery without a customer phone number");
    return '';
  }

  const categorySub = 'newspaper'; // Only newspaper deliveries supported

  const auth = getAuthInstance();
  const uid = auth?.currentUser?.uid;

  // 1. Ensure the parent document exists (good practice so it doesn't appear as a "ghost" document in Firestore)
  //    It must carry the owner's uid so Firestore rules can verify ownership.
  await db.collection(COL).doc(phone).set({
    phone,
    uid: uid || null, // Set UID from Firebase Auth
    userDetails: { name: delivery.name, address: delivery.address, phone: delivery.phone },
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  // 2. Add the specific order as a document inside the correct sub-collection
  const newOrderRef = db.collection(COL).doc(phone).collection(categorySub).doc();

  await newOrderRef.set({
    ...delivery,
    uid: uid || null, // Set UID from Firebase Auth
    createdAt: FieldValue.serverTimestamp(),
  });

  return newOrderRef.id;
}
