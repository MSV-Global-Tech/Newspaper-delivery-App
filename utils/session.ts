import * as SecureStore from 'expo-secure-store';

type SessionUser = {
  name: string;
  phone: string;
  address: string;
  isAdmin: boolean;
};

export type AdminOverviewSnapshot = {
  totalCustomers: number;
  activeSubs: number;
  totalMonthlyRevenue: number;
  pendingCount: number;
  totalSubscriptionFees: number;
  capturedAt: number;
};

const KEYS = {
  user: 'sessionUser',
  lastRoute: 'lastRoute',
  adminOverviewSnapshot: 'adminOverviewSnapshot',
  papersVersion: 'papersVersion',
  profileHash: 'profileHash',
} as const;

function isSessionUser(v: unknown): v is SessionUser {
  if (v == null || typeof v !== 'object') return false;
  const u = v as any;
  return (
    typeof u.name === 'string' &&
    typeof u.phone === 'string' &&
    typeof u.address === 'string' &&
    typeof u.isAdmin === 'boolean'
  );
}

export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEYS.user);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isSessionUser(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function setSessionUser(user: SessionUser | null): Promise<void> {
  try {
    if (!user) {
      await SecureStore.deleteItemAsync(KEYS.user);
      return;
    }
    await SecureStore.setItemAsync(KEYS.user, JSON.stringify(user));
  } catch {}
}

// The papers catalog version this device last downloaded. Tiny value, so
// SecureStore is fine — it lets a launch skip re-downloading the catalog.
export async function getCachedPapersVersion(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(KEYS.papersVersion)) ?? null;
  } catch {
    return null;
  }
}

export async function setCachedPapersVersion(version: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEYS.papersVersion, version);
  } catch {}
}

// Fingerprint of the profile this device last wrote to Firestore. On the next
// launch the app compares the restored profile against this and skips the write
// when nothing changed (saves one write per app open).
export async function getCachedProfileHash(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(KEYS.profileHash)) ?? null;
  } catch {
    return null;
  }
}

export async function setCachedProfileHash(hash: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEYS.profileHash, hash);
  } catch {}
}

// Per-customer history change stamps. The customer app reads a single cheap
// "changed" value (the parent deliveries doc's `updatedAt`, or the payments
// stamp on the user doc) and only re-downloads the whole history when it
// differs from the last one this device downloaded. One entry per user+kind so
// switching accounts never reuses another user's stamp.
export async function getCachedHistoryStamp(kind: 'deliveries' | 'payments' | 'users' | 'vendors', phone: string): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(`historyStamp_${kind}_${phone}`)) ?? null;
  } catch {
    return null;
  }
}

export async function setCachedHistoryStamp(kind: 'deliveries' | 'payments' | 'users' | 'vendors', phone: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(`historyStamp_${kind}_${phone}`, value);
  } catch {}
}

export async function getLastRoute(): Promise<string | null> {
  try {
    return (await SecureStore.getItemAsync(KEYS.lastRoute)) ?? null;
  } catch {
    return null;
  }
}

export async function setLastRoute(route: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEYS.lastRoute, route);
  } catch {}
}

function isAdminOverviewSnapshot(v: unknown): v is AdminOverviewSnapshot {
  if (v == null || typeof v !== 'object') return false;
  const s = v as any;
  return (
    typeof s.totalCustomers === 'number' &&
    typeof s.activeSubs === 'number' &&
    typeof s.totalMonthlyRevenue === 'number' &&
    typeof s.pendingCount === 'number' &&
    typeof s.totalSubscriptionFees === 'number' &&
    typeof s.capturedAt === 'number'
  );
}

export async function getAdminOverviewSnapshot(): Promise<AdminOverviewSnapshot | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEYS.adminOverviewSnapshot);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isAdminOverviewSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function setAdminOverviewSnapshot(snapshot: AdminOverviewSnapshot | null): Promise<void> {
  try {
    if (!snapshot) {
      await SecureStore.deleteItemAsync(KEYS.adminOverviewSnapshot);
      return;
    }
    await SecureStore.setItemAsync(KEYS.adminOverviewSnapshot, JSON.stringify(snapshot));
  } catch {}
}
