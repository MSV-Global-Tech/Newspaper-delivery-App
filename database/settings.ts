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

// ── Public settings doc (world-readable) ──────────────────────────────────────
// Holds NON-sensitive values that every phone may read, e.g. the papers catalog
// version. The Firestore rules let anyone read settings/public while keeping
// settings/app (admin identities, UPI ids) admin-only. NEVER put secrets here.
const PUBLIC_SETTINGS_DOC = db.collection('settings').doc('public');

// The papers catalog version. A device compares this one value (1 read) with the
// copy it cached, and only re-downloads the whole catalog when this changes.
export async function getPapersVersion(): Promise<string | null> {
  try {
    const snap = await PUBLIC_SETTINGS_DOC.get();
    const v = snap.data()?.papersVersion;
    return v == null ? null : String(v);
  } catch {
    return null;
  }
}

export async function setPapersVersion(version: string) {
  await PUBLIC_SETTINGS_DOC.set({ papersVersion: version }, { merge: true });
}

// ── Seed initial admin accounts if document does not exist ────────────────────
const INITIAL_ADMINS: AdminUserDoc[] = [
  { name: 'Akhil KS', phone: '9972505709' },
  { name: 'System Admin', phone: '8123363394' },
];

// Razorpay publishable key (key_id). Safe to ship in the app — the secret key
// stays only on the Cloudflare Worker.
const DEFAULT_RAZORPAY_KEY = 'rzp_live_SuVsRVG2xaLYv4';

// Resolve the permanent owners' current Firebase Auth UIDs from their user docs.
// The security rules grant admin access by UID (settings/app.adminUids), so the
// phone numbers in INITIAL_ADMINS are not enough on their own. A permanent admin
// who has not signed up yet has no UID and is skipped; it gets picked up on a
// later run once the account exists.
async function resolvePermanentAdminUids(): Promise<Record<string, string>> {
  const byPhone: Record<string, string> = {};
  for (const pAdmin of INITIAL_ADMINS) {
    try {
      const snap = await db.collection('users').doc(pAdmin.phone).get();
      const uid = snap.exists ? (snap.data()?.uid as string | undefined) : undefined;
      if (uid) byPhone[pAdmin.phone] = uid;
    } catch {
      // Non-fatal: keep the admins already resolved.
    }
  }
  return byPhone;
}

export async function seedSettings() {
  const snap = await SETTINGS_DOC.get();
  const permanentUidByPhone = await resolvePermanentAdminUids();

  if (snap.exists) {
    const data = snap.data();
    let currentAdmins: AdminUserDoc[] = data?.admins ?? [];

    // Ensure permanent admins are ALWAYS present, and carry their uid so the
    // adminUids list below can be checked against them.
    let adminsModified = false;
    for (const pAdmin of INITIAL_ADMINS) {
      const uid = permanentUidByPhone[pAdmin.phone];
      const existing = currentAdmins.find(a => a.phone === pAdmin.phone);
      if (!existing) {
        currentAdmins.push({ ...pAdmin, uid });
        adminsModified = true;
      } else if (uid && existing.uid !== uid) {
        currentAdmins = currentAdmins.map(a => (a.phone === pAdmin.phone ? { ...a, uid } : a));
        adminsModified = true;
      }
    }

    // Sync adminNumbers array from admins array for Firestore rules
    const adminNumbers = currentAdmins.map(a => a.phone);
    const numbersOutOfSync =
      JSON.stringify(data?.adminNumbers ?? []) !== JSON.stringify(adminNumbers);

    // adminUids is what the security rules actually check. Keep every existing
    // uid (so other admins are never dropped) and make sure every admin with a
    // known uid — including the permanent owners — is present. This is what
    // recovers the app when the list was missing or incomplete.
    const currentUids: string[] = Array.isArray(data?.adminUids) ? data.adminUids : [];
    const knownUids = currentAdmins.map(a => a.uid).filter((u): u is string => !!u);
    const adminUids = Array.from(new Set([...currentUids, ...knownUids]));
    const uidsChanged = adminUids.length !== currentUids.length;

    const patch: Record<string, any> = {};
    if (adminsModified || numbersOutOfSync) {
      patch.admins = currentAdmins;
      patch.adminNumbers = adminNumbers;
    }
    if (uidsChanged) patch.adminUids = adminUids;
    if (Object.keys(patch).length > 0) {
      await SETTINGS_DOC.update(patch);
    }

    // Backfill the Razorpay key for settings documents created before this field
    // existed. Without it the customer checkout shows "gateway is still loading".
    if (!data?.razorpayKey) {
      await SETTINGS_DOC.update({ razorpayKey: DEFAULT_RAZORPAY_KEY });
    }
    return;
  }

  const adminNumbers = INITIAL_ADMINS.map(a => a.phone);
  const firstAdminUids = INITIAL_ADMINS
    .map(a => permanentUidByPhone[a.phone])
    .filter((u): u is string => !!u);
  await SETTINGS_DOC.set({
    admins: INITIAL_ADMINS,
    adminNumbers,
    adminUids: firstAdminUids,
    paymentUpiId: '',
    paymentUpiName: '',
    paymentQrDataUrl: '',
    razorpayKey: DEFAULT_RAZORPAY_KEY, // Store here instead of hardcoded
  } satisfies AppSettingsDoc);
  console.log('[DB] Settings seeded with admins, adminUids and Razorpay key.');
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

// True when settings/app is missing data the app expects: a permanent admin, the
// adminNumbers mirror the rules read, or the Razorpay key. The listener below
// already holds this document, so the store uses this to skip the read-heavy
// seed on every admin open when nothing actually needs repairing.
function settingsNeedsSeed(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return true;
  const admins: AdminUserDoc[] = raw.admins ?? [];
  const missingPermanent = INITIAL_ADMINS.some((p) => !admins.some((a) => a.phone === p.phone));
  // A permanent admin entry without a stored uid means we could not confirm they
  // are in adminUids yet, so run the seed to (re)stamp and (re)list them.
  const permanentUidMissing = INITIAL_ADMINS.some((p) => {
    const a = admins.find((x) => x.phone === p.phone);
    return !a || !a.uid;
  });
  const numbersOutOfSync =
    JSON.stringify(raw.adminNumbers ?? []) !== JSON.stringify(admins.map((a) => a.phone));
  // adminUids is the list the security rules enforce; an empty/missing list means
  // no one — not even the permanent owners — can act as an admin.
  const adminUidsMissing = !Array.isArray(raw.adminUids) || raw.adminUids.length === 0;
  return (
    missingPermanent ||
    permanentUidMissing ||
    numbersOutOfSync ||
    adminUidsMissing ||
    !raw.razorpayKey
  );
}

export function listenAppSettings(callback: (settings: AppSettingsDoc, needsSeed: boolean) => void) {
  return SETTINGS_DOC.onSnapshot(
    (snap: any) => {
      const raw: any = snap.data();
      const data: any = raw ?? {};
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
        // Must be passed through: the checkout screen reads settings.razorpayKey.
        // Without this the key stayed empty and "Pay" only ever showed
        // "Payment gateway is still loading".
        razorpayKey: String(data?.razorpayKey ?? ''),
      }, settingsNeedsSeed(raw));
    },
    (error: any) => {
      console.error('[DB] listenAppSettings error:', error?.code, error?.message);
      callback({
        admins: INITIAL_ADMINS,
        adminNumbers: INITIAL_ADMINS.map(a => a.phone),
        paymentUpiId: '',
        paymentUpiName: '',
        paymentQrDataUrl: '',
      }, true);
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
