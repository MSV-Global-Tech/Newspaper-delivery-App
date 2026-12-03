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
// `opts.uid` scopes the query to one customer's own deliveries. Firestore can
// only allow a query it can *prove* is safe: the read rule is based on `uid`, so
// a customer must filter by `uid` (an unfiltered query, or one filtered by any
// other field, is rejected and returns nothing). Admins pass no opts to read all.
export function listenDeliveries(callback: (docs: DeliveryDoc[]) => void, opts?: { uid?: string }) {
  let newsDocs: DeliveryDoc[] = [];

  const emit = () => {
    callback(newsDocs);
  };

  let query: any = db.collectionGroup('newspaper');
  if (opts?.uid) {
    query = query.where('uid', '==', opts.uid);
  }

  const unsubNews = query.onSnapshot((snap: any) => {
    newsDocs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
    emit();
  }, (error: any) => console.error('[DB] listenDeliveries (newspaper) error:', error?.message));

  // Return a single unsubscribe function that cleans up all listeners
  return () => {
    unsubNews();
  };
}

// ── Change-gated customer reads ──────────────────────────────────────────────
// A customer's history can grow without bound, but the parent doc
// `deliveries/{phone}` carries an `updatedAt` stamp that changes on every add
// (there is no update/delete path) and is readable by the owner. That makes it a
// cheap, always-current change signal: the app watches ONLY this one doc and
// re-downloads the full history just when the stamp actually moved.

function stampToKey(t: any): string {
  if (t == null) return '0';
  if (typeof t.toMillis === 'function') return String(t.toMillis());
  if (typeof t.seconds === 'number') return String(t.seconds * 1000);
  return String(t);
}

// Live watch on the parent doc. Fires with the current stamp whenever it
// changes (skipping the local-cache replay so we never act on stale data).
export function listenDeliveriesStamp(phone: string, callback: (stamp: string) => void) {
  return db.collection(COL).doc(phone).onSnapshot(
    (snap: any) => {
      if (snap.metadata?.fromCache) return; // ignore the device-cache replay
      callback(stampToKey(snap.exists ? (snap.data() as any)?.updatedAt : null));
    },
    (error: any) => console.error('[DB] listenDeliveriesStamp error:', error?.code, error?.message)
  );
}

// One-shot read of a customer's own deliveries — billed, one read per delivery.
// Only call this when the parent stamp actually changed.
export async function fetchDeliveries(uid: string): Promise<DeliveryDoc[]> {
  const snap = await db.collectionGroup('newspaper').where('uid', '==', uid).get();
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
}

// Cache read — served from the device, NOT billed by Firestore.
export async function fetchDeliveriesFromCache(uid: string): Promise<DeliveryDoc[]> {
  const snap = await db.collectionGroup('newspaper').where('uid', '==', uid).get({ source: 'cache' });
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
}

// ── Admin change-gated reads ─────────────────────────────────────────────────
// The admin needs every subscription, so a full download costs one read per
// subscription on EVERY open. These helpers let the admin app show the device
// cache instantly and then pay only for a cheap COUNT (a Firestore aggregation,
// ≈1 read per 1,000 docs), re-downloading the full list only when it changed.

// Every subscription across all customers (admins only — no uid filter).
export async function fetchAllDeliveries(): Promise<DeliveryDoc[]> {
  const snap = await db.collectionGroup('newspaper').get();
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
}

// Device cache — NOT billed by Firestore.
export async function fetchAllDeliveriesFromCache(): Promise<DeliveryDoc[]> {
  const snap = await db.collectionGroup('newspaper').get({ source: 'cache' });
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as DeliveryDoc));
}

// Cheap count of every subscription. Billed as ~1 read per 1,000 documents.
export async function fetchDeliveriesCount(): Promise<number> {
  const snap = await db.collectionGroup('newspaper').count().get();
  return (snap.data() as any)?.count ?? 0;
}

// ── Add a new subscription delivery ─────────────────────────────────────────
// `opts.docId` makes the write idempotent: passing a stable id (e.g. the Razorpay
// payment id) means a retry overwrites the same document instead of duplicating it.
export async function addDelivery(delivery: Omit<DeliveryDoc, 'id'>, opts?: { docId?: string }) {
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
  const newOrderRef = opts?.docId
    ? db.collection(COL).doc(phone).collection(categorySub).doc(opts.docId)
    : db.collection(COL).doc(phone).collection(categorySub).doc();

  await newOrderRef.set({
    ...delivery,
    uid: uid || null, // Set UID from Firebase Auth
    createdAt: FieldValue.serverTimestamp(),
  });

  return newOrderRef.id;
}
