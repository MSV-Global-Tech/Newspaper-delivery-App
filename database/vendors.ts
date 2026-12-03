/**
 * database/vendors.ts
 * Stores vendor profiles in the 'vendors' collection.
 */
import { db } from './firebase';

export interface VendorPayment {
  id: string;
  amount: number;
  date: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  screenshot: string;
}

export interface VendorBillItem {
  id: string;
  name: string;
  amount: number;
}

export interface VendorBill {
  id: string;
  month: string;
  date: string;
  deadline?: string; // ISO string
  items: VendorBillItem[];
  totalAmount: number;
  status: 'Unpaid' | 'Paid' | 'Pending Approval';
  paymentProof?: string;
  paidAt?: string;
}

export interface VendorDoc {
  id: string;
  name: string;
  phone?: string;
  address?: string;
  secretCode: string; // Last 4 digits of phone
  paymentAmount?: number; // Kept for backwards compatibility
  deadline?: string; // ISO String
  bills?: VendorBill[];
  paymentHistory: VendorPayment[];
  createdAt?: string;
  lastLoginAt?: string; // Track last login timestamp for inactive vendor cleanup
  currentSessionToken?: string;
  email?: string; // For Firebase Auth
  uid?: string; // Firebase Auth UID for security
}

export interface PublicVendorLookupDoc {
  id: string;
  name: string;
  secretCode: string;
  email?: string;
  uid?: string;
}

const COL = 'vendors';

export async function saveVendor(vendor: VendorDoc) {
  // Use the id as the document ID for easy reference
  await db.collection(COL).doc(vendor.id).set(vendor, { merge: true });
}

export async function fetchVendorById(id: string): Promise<VendorDoc | null> {
  const snap = await db.collection(COL).doc(id).get();
  return snap.exists ? (snap.data() as VendorDoc) : null;
}

export async function fetchVendorByCode(secretCode: string): Promise<VendorDoc | null> {
  const snap = await db.collection(COL).where("secretCode", "==", secretCode).get();
  if (!snap.empty) {
    return snap.docs[0].data() as VendorDoc;
  }
  return null;
}

// ── Whole-collection reads for the admin Vendors tab (change-gated) ──────────
export async function fetchAllVendors(): Promise<VendorDoc[]> {
  const snap = await db.collection(COL).get();
  return snap.docs.map((d: any) => d.data() as VendorDoc);
}

// Same list from the device cache — 0 server reads. Paints the admin list
// instantly before the cheap count probe runs.
export async function fetchAllVendorsFromCache(): Promise<VendorDoc[]> {
  const snap = await db.collection(COL).get({ source: 'cache' });
  return snap.docs.map((d: any) => d.data() as VendorDoc);
}

// Cheap aggregation count (~1 read per 1,000 docs) used as the change stamp.
export async function fetchVendorsCount(): Promise<number> {
  const snap = await db.collection(COL).count().get();
  return (snap.data() as any)?.count ?? 0;
}

export function listenVendors(callback: (docs: VendorDoc[]) => void) {
  return db.collection(COL).onSnapshot(
    (snap: any) => {
      const items = snap.docs.map((d: any) => d.data() as VendorDoc);
      callback(items);
    },
    (error: any) => {
      console.error('[DB] listenVendors error:', error?.code, error?.message);
    }
  );
}

export function listenVendor(id: string, callback: (doc: VendorDoc | null) => void) {
  return db.collection(COL).doc(id).onSnapshot(
    (snap: any) => {
      callback(snap.exists ? (snap.data() as VendorDoc) : null);
    },
    (error: any) => {
      console.error('[DB] listenVendor error:', error?.code, error?.message);
    }
  );
}

export async function updateVendor(id: string, data: Partial<VendorDoc>) {
  await db.collection(COL).doc(id).update(data);
}

// Single delete path for vendors: the admin "Delete vendor" and the admin
// "Delete inactive vendors" cleanup both call this, so the vendor document and
// its public lookup are always removed together.
export async function deleteVendor(id: string) {
  await db.collection(COL).doc(id).delete();

  // Also remove the public vendor lookup so the vendor ID is fully released
  try {
    await db.collection(LOOKUP_COL).doc(id).delete();
  } catch (error) {
    console.error('[DB] Error deleting vendor lookup:', error);
  }
}

// ── Public Vendor Lookup Management ───────────────────────────────────────
// Minimal lookup collection with only vendor ID, name, secret code, and email
const LOOKUP_COL = 'publicVendorLookup';

export async function createPublicVendorLookup(vendor: { id: string; name: string; secretCode: string; email?: string; uid?: string }) {
  await db.collection(LOOKUP_COL).doc(vendor.id).set({
    id: vendor.id,
    name: vendor.name,
    secretCode: vendor.secretCode,
    email: vendor.email,
    uid: vendor.uid,
  });
}

// ── Vendor login identity ─────────────────────────────────────────────────
// Firebase Auth needs a real email and a password of at least 6 characters, but
// a vendor only ever types "Vendor ID + 4-digit secret code". So the login
// identity is derived deterministically from those two values and is never shown
// to anyone (form and workflow stay exactly the same).
const VENDOR_EMAIL_DOMAIN = 'vendor.newspaperdelivery.app';

export function vendorEmailFor(vendorId: string): string {
  return `${vendorId.trim().toLowerCase()}@${VENDOR_EMAIL_DOMAIN}`;
}

// e.g. "vend001" + "1234" → "vend0011234" (always >= 6 chars, unlike the bare code).
export function vendorPasswordFor(vendorId: string, secretCode: string): string {
  return `${vendorId.trim().toLowerCase()}${secretCode.trim()}`;
}

/**
 * Makes sure an existing vendor can log in: writes the hidden login email onto
 * the vendor document (if missing) and (re)creates the public lookup the login
 * screen reads. Idempotent — safe to call for every vendor.
 */
export async function ensureVendorLoginSetup(vendor: Pick<VendorDoc, 'id' | 'name' | 'secretCode' | 'email' | 'uid'>): Promise<void> {
  const email = vendor.email || vendorEmailFor(vendor.id);
  if (!vendor.email) {
    await updateVendor(vendor.id, { email });
  }
  await createPublicVendorLookup({
    id: vendor.id,
    name: vendor.name,
    secretCode: vendor.secretCode,
    email,
    uid: vendor.uid,
  });
}

export async function fetchPublicVendorLookup(id: string): Promise<PublicVendorLookupDoc | null> {
  const snap = await db.collection(LOOKUP_COL).doc(id).get();
  return snap.exists ? (snap.data() as PublicVendorLookupDoc) : null;
}

export async function deletePublicVendorLookup(id: string) {
  await db.collection(LOOKUP_COL).doc(id).delete();
}
