/**
 * database/settings.ts
 * Stores app-level settings in Firestore.
 * Holds admin profiles containing name, phone, and Firebase Auth UID.
 */
import { db } from './firebase';

export interface AdminUserDoc {
  name: string;
  phone: string; // Phone for backward compatibility
  uid?: string; // Firebase Auth UID (secure, not exposed in APK)
}

export interface AppSettingsDoc {
  admins: AdminUserDoc[];
  adminNumbers?: string[]; // Array of admin phone numbers for server-side rule checks
  adminUids?: string[]; // Array of admin UIDs for server-side rule checks
  paymentUpiId?: string;
  paymentUpiName?: string;
  paymentQrDataUrl?: string;
  razorpayKey?: string; // Razorpay key (stored in Firestore, not hardcoded)
}

const SETTINGS_DOC = db.collection('settings').doc('app');

// ── Seed initial admin accounts if document does not exist ────────────────────
const INITIAL_ADMINS: AdminUserDoc[] = [
  { name: 'Akhil KS', phone: '9972505709' },
  { name: 'System Admin', phone: '8123363394' },
];

export async function seedSettings() {
  const snap = await SETTINGS_DOC.get();
  if (snap.exists) {
    const data = snap.data();
    let currentAdmins: AdminUserDoc[] = data?.admins ?? [];

    // Ensure permanent admins are ALWAYS present in the DB
    let modified = false;
    for (const pAdmin of INITIAL_ADMINS) {
      if (!currentAdmins.some(a => a.phone === pAdmin.phone)) {
        currentAdmins.push(pAdmin);
        modified = true;
      }
    }

    // Sync adminNumbers array from admins array for Firestore rules
    const adminNumbers = currentAdmins.map(a => a.phone);
    if (JSON.stringify(data?.adminNumbers ?? []) !== JSON.stringify(adminNumbers)) {
      await SETTINGS_DOC.update({ admins: currentAdmins, adminNumbers });
    } else if (modified) {
      await SETTINGS_DOC.update({ admins: currentAdmins });
    }
    return;
  }
  const adminNumbers = INITIAL_ADMINS.map(a => a.phone);
  await SETTINGS_DOC.set({
    admins: INITIAL_ADMINS,
    adminNumbers,
    paymentUpiId: '',
    paymentUpiName: '',
    paymentQrDataUrl: '',
    razorpayKey: 'rzp_live_SuVsRVG2xaLYv4', // Store here instead of hardcoded
  } satisfies AppSettingsDoc);
  console.log('[DB] Settings seeded with admins and Razorpay key.');
}

// ── Real-time listener for admin users ─────────────────────────────────────
export function listenAdminNumbers(callback: (admins: AdminUserDoc[]) => void) {
  return SETTINGS_DOC.onSnapshot(
    (snap: any) => {
      const data = snap.data();
      let admins: AdminUserDoc[] = data?.admins ?? INITIAL_ADMINS;
      INITIAL_ADMINS.forEach(pAdmin => {
        if (!admins.some(a => a.phone === pAdmin.phone)) {
          admins = [...admins, pAdmin];
        }
      });
      callback(admins);
    },
    (error: any) => {
      console.error('[DB] listenAdminNumbers error:', error?.code, error?.message);
      callback(INITIAL_ADMINS);
    }
  );
}

export function listenAppSettings(callback: (settings: AppSettingsDoc) => void) {
  return SETTINGS_DOC.onSnapshot(
    (snap: any) => {
      const data: any = snap.data() ?? {};
      let admins: AdminUserDoc[] = data?.admins ?? INITIAL_ADMINS;
      INITIAL_ADMINS.forEach((pAdmin) => {
        if (!admins.some((a) => a.phone === pAdmin.phone)) {
          admins = [...admins, pAdmin];
        }
      });
      callback({
        admins,
        adminNumbers: data?.adminNumbers ?? admins.map(a => a.phone),
        paymentUpiId: String(data?.paymentUpiId ?? ''),
        paymentUpiName: String(data?.paymentUpiName ?? ''),
        paymentQrDataUrl: String(data?.paymentQrDataUrl ?? ''),
      });
    },
    (error: any) => {
      console.error('[DB] listenAppSettings error:', error?.code, error?.message);
      callback({
        admins: INITIAL_ADMINS,
        adminNumbers: INITIAL_ADMINS.map(a => a.phone),
        paymentUpiId: '',
        paymentUpiName: '',
        paymentQrDataUrl: '',
      });
    }
  );
}

export async function updatePaymentSettings(
  data: Partial<Pick<AppSettingsDoc, 'paymentUpiId' | 'paymentUpiName' | 'paymentQrDataUrl'>>
) {
  await SETTINGS_DOC.update(data as any);
}

// ── Add an admin profile ──────────────────────────────────────────────────────
// Grants FULL admin access. Access is enforced by the Firestore rules through
// settings/app.adminUids, so the phone alone is not enough: the user's Firebase
// Auth UID (stored on users/{phone}.uid at signup/login) must be added there too.
// The number must therefore have an account already, otherwise there is no UID to
// grant and we fail loudly instead of half-adding a "fake" admin.
export async function addAdminNumber(phone: string, name: string) {
  const userSnap = await db.collection('users').doc(phone).get();
  const uid = userSnap.exists ? (userSnap.data()?.uid as string | undefined) : undefined;
  if (!uid) {
    throw new Error(
      `${phone} has no account yet. Ask them to install the app and sign up once, then try again.`
    );
  }

  const snap = await SETTINGS_DOC.get();
  const data: any = snap.data() ?? {};
  const currentAdmins: AdminUserDoc[] = data.admins ?? [];
  const currentUids: string[] = Array.isArray(data.adminUids) ? data.adminUids : [];

  const admins: AdminUserDoc[] = currentAdmins.some(a => a.phone === phone)
    ? currentAdmins.map(a => (a.phone === phone ? { ...a, name, uid } : a))
    : [...currentAdmins, { name, phone, uid }];
  const adminNumbers = admins.map(a => a.phone);
  // Keep every existing UID (including the permanent owners) and append this one.
  const adminUids = currentUids.includes(uid) ? currentUids : [...currentUids, uid];

  await SETTINGS_DOC.update({ admins, adminNumbers, adminUids });

  // Keep the profile flag in sync so this account is treated as an admin on login.
  await db.collection('users').doc(phone).set({ isAdmin: true }, { merge: true });
}

// ── Remove an admin profile ───────────────────────────────────────────────────
// Also revokes the UID from settings/app.adminUids, otherwise the account keeps
// full database access through the rules even after the Admin tab disappears.
export async function removeAdminNumber(phone: string) {
  // Prevent deleting permanent owner accounts
  if (phone === '9972505709' || phone === '8123363394') return;
  const snap = await SETTINGS_DOC.get();
  const data: any = snap.data() ?? {};
  const currentAdmins: AdminUserDoc[] = data.admins ?? [];
  const currentUids: string[] = Array.isArray(data.adminUids) ? data.adminUids : [];

  const entry = currentAdmins.find(a => a.phone === phone);
  let uid = entry?.uid;
  if (!uid) {
    const userSnap = await db.collection('users').doc(phone).get();
    uid = userSnap.exists ? (userSnap.data()?.uid as string | undefined) : undefined;
  }

  const admins = currentAdmins.filter(a => a.phone !== phone);
  const adminNumbers = admins.map(a => a.phone);
  const adminUids = uid ? currentUids.filter(u => u !== uid) : currentUids;

  await SETTINGS_DOC.update({ admins, adminNumbers, adminUids });

  await db.collection('users').doc(phone).set({ isAdmin: false }, { merge: true });
}
