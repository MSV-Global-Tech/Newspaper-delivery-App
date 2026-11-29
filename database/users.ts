/**
 * database/users.ts
 * Stores user profiles in the 'users' collection, keyed by phone number.
 */
import { db } from './firebase';

export interface UserDoc {
  name: string;
  phone: string;
  address: string;
  isAdmin: boolean;
  customerKind?: 'new' | 'legacy';
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  createdAt?: any;
  lastLoginAt?: any; // Track last login timestamp for inactive user cleanup
  bills?: CustomerBill[];
  paymentHistory?: CustomerPayment[];
  email?: string;
  alias?: string; // Admin alias for easy identification
  contactedOwner?: boolean; // Track if customer has contacted owner for subscription
  hasNewBill?: boolean; // Flag for new bill notification badge
  location?: { latitude: number; longitude: number } | null; // GPS coordinates for location verification
  detectedLocation?: string | null; // auto-detected address string at signup
  uid?: string; // Firebase Auth UID for security
}

export interface PublicLoginLookupDoc {
  phone: string;
  email: string;
  uid?: string; // Firebase Auth UID for security
}

export interface CustomerBillItem {
  id: string;
  name: string;
  amount: number;
}

export interface CustomerBill {
  id: string;
  month: string;
  date: string;
  items: CustomerBillItem[];
  totalAmount: number;
  status: 'Unpaid' | 'Paid';
  paymentProof?: string;
  paidAt?: string;
}

export interface CustomerPayment {
  id: string;
  amount: number;
  date: string;
  status: 'Paid' | 'Approved' | 'Rejected' | 'Pending';
  screenshot?: string;
}

const COL = 'users';

// ── Save or overwrite a user profile ────────────────────────────────────────
export async function saveUser(user: UserDoc) {
  await db.collection(COL).doc(user.phone).set(user, { merge: true });
}

// ── Fetch a user profile by phone number ────────────────────────────────────
export async function fetchUser(phone: string): Promise<UserDoc | null> {
  const snap = await db.collection(COL).doc(phone).get();
  return snap.exists ? (snap.data() as UserDoc) : null;
}

export async function listUsers(): Promise<UserDoc[]> {
  const snap = await db.collection(COL).get();
  return snap.docs.map((d: any) => d.data() as UserDoc);
}

export function listenUsers(callback: (docs: UserDoc[]) => void) {
  return db.collection(COL).onSnapshot(
    (snap: any) => {
      const items = snap.docs.map((d: any) => d.data() as UserDoc);
      callback(items);
    },
    (error: any) => {
      console.error('[DB] listenUsers error:', error?.code, error?.message);
    }
  );
}

export async function updateUser(phone: string, data: Partial<UserDoc>) {
  await db.collection(COL).doc(phone).update(data);
}

// ── Delete a user profile and related data ──────────────────────────────────
// Single delete path for customers: the profile "Delete Account", the admin
// "Delete user" and the admin "Delete inactive users" cleanup all call this,
// so every route removes exactly the same data.
export async function deleteUser(phone: string) {
  // Delete the user document
  await db.collection(COL).doc(phone).delete();

  // Delete deliveries for this user (all categories + the parent doc)
  try {
    for (const category of ['newspaper', 'milk', 'watercan']) {
      const deliveriesSnap = await db.collection('deliveries').doc(phone).collection(category).get();
      for (const subDoc of deliveriesSnap.docs) {
        await subDoc.ref.delete();
      }
    }
    await db.collection('deliveries').doc(phone).delete();
  } catch (error) {
    console.error('[DB] Error deleting deliveries:', error);
  }

  // Delete payments for this user
  try {
    const paymentsSnap = await db.collection('payments').where('customerPhone', '==', phone).get();
    for (const paymentDoc of paymentsSnap.docs) {
      await paymentDoc.ref.delete();
    }
  } catch (error) {
    console.error('[DB] Error deleting payments:', error);
  }

  // Delete the public login lookup (phone -> email) so the number is fully removed
  try {
    await db.collection(LOOKUP_COL).doc(phone).delete();
  } catch (error) {
    console.error('[DB] Error deleting login lookup:', error);
  }

  // Note: Related data in other collections should be cleaned up
}

// ── Real-time listener for a single user (for customers to receive bill updates) ──
export function listenUser(phone: string, callback: (data: UserDoc | null) => void) {
  return db.collection(COL).doc(phone).onSnapshot(
    (snap: any) => {
      callback(snap.exists ? (snap.data() as UserDoc) : null);
    },
    (error: any) => {
      console.error('[DB] listenUser error:', error?.code, error?.message);
    }
  );
}

// ── Bills Management ────────────────────────────────────────────────────────
export async function updateCustomerBill(phone: string, bills: CustomerBill[]) {
  await db.collection(COL).doc(phone).update({ bills });
}

// ── Public Login Lookup Management ─────────────────────────────────────────
// Minimal lookup collection with only email (no sensitive data)
const LOOKUP_COL = 'publicLoginLookup';

export async function createPublicLoginLookup(phone: string, email: string, uid?: string) {
  await db.collection(LOOKUP_COL).doc(phone).set({
    phone,
    email,
    uid,
  });
}

export async function fetchPublicLoginLookup(phone: string): Promise<PublicLoginLookupDoc | null> {
  const snap = await db.collection(LOOKUP_COL).doc(phone).get();
  return snap.exists ? (snap.data() as PublicLoginLookupDoc) : null;
}

// Find a login lookup by the email used at signup (for email-based password reset)
export async function findPublicLoginLookupByEmail(email: string): Promise<PublicLoginLookupDoc | null> {
  const snap = await db
    .collection(LOOKUP_COL)
    .where('email', '==', email)
    .limit(1)
    .get();
  return snap.empty ? null : (snap.docs[0].data() as PublicLoginLookupDoc);
}

export async function deletePublicLoginLookup(phone: string) {
  await db.collection(LOOKUP_COL).doc(phone).delete();
}
