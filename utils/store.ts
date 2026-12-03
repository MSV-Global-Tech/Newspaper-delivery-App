/**
 * utils/store.ts
 * In-memory state cache backed by Firebase Firestore.
 * All reads are synchronous (from local cache).
 * All writes go to both local cache and Firestore for instant UI + persistence.
 *
 * ⚠️ DO NOT EDIT paper names/prices/category/image in this file.
 *    Edit 👉 database/papers_catalog.ts  (single source of truth)
 */
import { resolvePaperImage } from '../assets/images';
import {
  listenDeliveries,
  listenDeliveriesStamp,
  fetchDeliveries,
  fetchDeliveriesFromCache,
  fetchAllDeliveries,
  fetchAllDeliveriesFromCache,
  fetchDeliveriesCount,
  addPaper as fbAddPaper,
  updatePaper as fbUpdatePaper,
  deletePaper as fbDeletePaper,
  seedPapers,
  isCatalogComplete,
  listenAppSettings,
  updatePaymentSettings as fbUpdatePaymentSettings,
  addAdminNumber as fbAddAdminNumber,
  removeAdminNumber as fbRemoveAdminNumber,
  seedSettings,
  saveUser,
  listenPaymentsForMonth,
  fetchPayments,
  fetchPaymentsFromCache,
  fetchPaymentsForCustomer,
  fetchPaymentsForMonth,
  fetchPaymentsForMonthFromCache,
  fetchPaymentsCountForMonth,
  addPayment as fbAddPayment,
  updatePayment as fbUpdatePayment,
  PAPERS_CATALOG_WITH_IDS,
  fetchPapersFromServer,
  fetchPapersFromCache,
  getPapersVersion,
  listenVendors,
  listenVendor,
  listenUser,
  listenUsers,
  listUsers,
  listUsersFromCache,
  getUsersCount,
  fetchAllVendors,
  fetchAllVendorsFromCache,
  fetchVendorsCount,
} from '../database';
import type { AdminUserDoc, AppSettingsDoc, NewspaperDoc, PaymentDoc, UserDoc, VendorDoc } from '../database';
import { getAuthInstance } from '../database/firebase';
import { setSessionUser, getCachedPapersVersion, setCachedPapersVersion, getCachedProfileHash, setCachedProfileHash, getCachedHistoryStamp, setCachedHistoryStamp } from './session';

export type { AdminUserDoc, VendorDoc };

// ── Types ────────────────────────────────────────────────────────────────────
export interface User {
  name: string;
  phone: string;
  address: string;
  isAdmin: boolean;
  customerKind?: 'new' | 'legacy';
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  isVendor?: boolean;
  vendorData?: VendorDoc;
  sessionToken?: string;
  email?: string;
  contactedOwner?: boolean;
  hasNewBill?: boolean;
}

export interface Delivery {
  id: string;
  name: string;
  phone?: string;
  address: string;
  paperName: string;
  src: any;
  time: string;
  priceDay?: number;
  priceMonth?: number;
  plan?: string;
  startDate?: string;
  days?: string[];
  paymentMethod?: string;
  category?: 'Newspaper';
  quantity?: number;
  imageSrc?: string;
  homeImageUri?: string;
  location?: { lat: number; lng: number };
}

export interface Newspaper {
  id: string;
  name: string;
  language: string;
  category: 'Paper' | 'Magazine';
  priceDay: number;
  priceMonth: number;
  rating: number;
  src: any;
  imageSrc?: string;
}

export interface Payment {
  id: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  method: string;
  txnId: string;
  status: 'Paid' | 'Pending';
  forMonth: string;
  category?: 'Newspaper';
  createdAt?: any;
}

// ── Image resolution ───────────────────────────────────────────────────────────────
// imageSrc = exact filename (with extension) stored in Firestore.
// resolvePaperImage() maps it to a React Native Image source.
export function resolveImage(imageSrc: string): any {
  return resolvePaperImage(imageSrc);
}

// ── Local in-memory cache (initial values shown until Firebase responds) ──────
let currentUser: User | null = null;

// ─────────────────────────────────────────────────────────────────────────────
// ✅ availablePapers IS DERIVED AUTOMATICALLY FROM THE SINGLE SOURCE CATALOG.
//    Any edit to database/papers_catalog.ts automatically updates this fallback.
//    (same stable IDs, same mapping rules as Firestore seed — 0 duplication.)
// ─────────────────────────────────────────────────────────────────────────────
let availablePapers: Newspaper[] = PAPERS_CATALOG_WITH_IDS.map((c) => ({
  id: c.stableId,
  name: c.name,
  language: c.language,
  category: c.category,
  priceDay: c.priceDay,
  priceMonth: c.priceMonth,
  rating: c.rating,
  imageSrc: c.image ?? '',
  src: resolvePaperImage(c.image ?? ''),
}));

let adminUsers: AdminUserDoc[] = [
  { name: 'System Admin', phone: '8123363394' },
  { name: 'Akhil KS', phone: '9972505709' },
];

let appSettings: AppSettingsDoc = {
  admins: adminUsers,
  paymentUpiId: '',
  paymentUpiName: '',
  paymentQrDataUrl: '',
};

let deliveries: Delivery[] = [];


let payments: Payment[] = [];
let currentCalendarMarks: Record<string, string> = {};
let allVendors: VendorDoc[] = [];
// Admin-only: the whole customer list, needed by the Customers tab. Downloaded
// lazily and change-gated (never on a plain customer/vendor open).
let allUsers: UserDoc[] = [];

// ─────────────────────────────────────────────────────────────────────────────
// 🧊 CATALOG NAME → IMAGE LUT (built ONCE).
//    For every paper name that exists in the CATALOG:
//       → image ALWAYS comes from the catalog, period.
//    Old Firestore imageSrc values are COMPLETELY IGNORED for catalog papers.
//    Non-catalog papers (custom admin-added later) still use doc.imageSrc
//    because they aren't in the catalog at all.
//    This GUARANTEES: no 1-second "flash to wrong logo" when Firebase connects,
//    regardless of how stale the seeded `imageSrc` field in Firestore is.
// ─────────────────────────────────────────────────────────────────────────────
const CATALOG_NAME_TO_IMAGE: Map<string, string> = new Map(
  PAPERS_CATALOG_WITH_IDS.map((c) => [c.name, c.image])
);
const CATALOG_PAPERNAME_TO_IMAGE = (paperName: string | null | undefined, fallbackSrc?: string | null): string => {
  if (paperName != null) {
    const fromCatalog = CATALOG_NAME_TO_IMAGE.get(paperName);
    if (fromCatalog != null) return fromCatalog;
  }
  // Fall back to the document's imageSrc only for custom/admin papers.
  // It can be a file:// / content:// URI for gallery images OR empty ''
  // when no image has been picked yet — NEVER auto-assign a default logo.
  return fallbackSrc ?? '';
};

const listeners = new Set<() => void>();

// ── Pub/Sub ──────────────────────────────────────────────────────────────────
function notify() {
  listeners.forEach((l) => l());
}

let paymentsUnsubscribe: (() => void) | null = null;

// Firebase Auth UID of the customer whose payments are currently being tracked.
// Set only for regular customers; the user-doc listener uses it to re-download
// the payments list when the doc's `paymentsChanged` stamp moves.
let currentPaymentsUid: string | null = null;
// True once we hold a trustworthy local copy of the customer's payments list
// (served from the device cache or fetched). Guards against a cleared/evicted
// device cache: without a local copy we must download even when the stamp
// looks unchanged.
let customerPaymentsKnown = false;

// ── Admin payments: one month at a time ──────────────────────────────────────
// The payments collection grows without bound, so the admin no longer reads all
// of it. `adminMonthUnsub` watches ONLY the selected month; `adminCustomerPayments`
// holds the extra history loaded on demand when the admin opens a customer. The
// visible list is their union.
let adminMonthUnsub: (() => void) | null = null;
let adminPaymentsMonth: string | null = null;
let adminMonthPayments: PaymentDoc[] = [];
let adminCustomerPayments: PaymentDoc[] = [];

function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function paymentCreatedMs(p: any): number {
  const t = p?.createdAt;
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return 0;
}

// Union the month's live list with any on-demand history, newest first.
function recomputeAdminPayments() {
  const map = new Map<string, PaymentDoc>();
  for (const p of adminCustomerPayments) map.set(p.id, p);
  for (const p of adminMonthPayments) map.set(p.id, p);
  payments = Array.from(map.values()).sort((a, b) => paymentCreatedMs(b) - paymentCreatedMs(a));
  notify();
}

function resetAdminPayments() {
  if (adminMonthUnsub) {
    adminMonthUnsub();
    adminMonthUnsub = null;
  }
  adminPaymentsMonth = null;
  adminMonthPayments = [];
  adminCustomerPayments = [];
}

// (Re)attach to one month's payments, change-gated (device cache + cheap count).
// A full month costs one read per payment on every open, so the admin app shows
// the cached month instantly and re-downloads only when the month's payment
// count changed. If the count probe fails (e.g. offline), it falls back to the
// original live listener so the admin never sees stale or empty data.
const ADMIN_PAYMENTS_THROTTLE_MS = 2 * 60 * 1000; // in-session re-check gap
let adminPaymentsLoading = false;
let adminPaymentsCheckedAt = 0;

// Does a payment's `forMonth` belong to the given "YYYY-MM" month key? Payments
// are stored either as "2026-12" or "December 2026".
function forMonthMatches(forMonth: string | undefined, monthKey: string): boolean {
  if (!forMonth) return false;
  if (forMonth === monthKey) return true;
  const [y, m] = monthKey.split('-').map(Number);
  const long = new Date(y, Math.max(0, (m || 1) - 1), 1)
    .toLocaleString('en-US', { month: 'long', year: 'numeric' });
  return forMonth === long;
}

function probeAdminPaymentsMonth(month: string, known: boolean) {
  if (adminPaymentsLoading) return;
  adminPaymentsLoading = true;
  adminPaymentsCheckedAt = Date.now();
  fetchPaymentsCountForMonth(month)
    .then(async (count) => {
      const stamp = String(count);
      const previous = known ? await getCachedHistoryStamp('payments', `admin:${month}`) : null;
      if (known && previous === stamp) return; // unchanged → the local month is current
      const docs = await fetchPaymentsForMonth(month);
      adminMonthPayments = docs;
      recomputeAdminPayments();
      await setCachedHistoryStamp('payments', `admin:${month}`, stamp);
    })
    .catch((e) => {
      // Aggregation unavailable → keep the original behaviour: one live read of
      // the whole month, so the admin still gets accurate, real-time data.
      console.warn('[Store] admin payments count failed, using live listener:', e);
      try {
        adminMonthUnsub = listenPaymentsForMonth(month, (docs) => {
          adminMonthPayments = docs;
          recomputeAdminPayments();
        });
      } catch {}
    })
    .finally(() => {
      adminPaymentsLoading = false;
    });
}

function startAdminPaymentsMonth(month: string) {
  if (adminMonthUnsub) {
    adminMonthUnsub();
    adminMonthUnsub = null;
  }
  adminPaymentsMonth = month;
  adminMonthPayments = [];
  adminPaymentsLoading = false;
  adminPaymentsCheckedAt = 0; // a freshly selected month is always probed
  let known = false;
  // 1. Paint the last-downloaded month instantly (0 server reads).
  fetchPaymentsForMonthFromCache(month)
    .then((docs) => {
      if (!docs.length) return;
      adminMonthPayments = docs;
      known = true;
      recomputeAdminPayments();
    })
    .catch(() => {})
    .finally(() => probeAdminPaymentsMonth(month, known));
}

// Turn a Firestore timestamp (Timestamp | {seconds} | null) into a stable string
// key we can compare against the cached one.
function stampKey(t: any): string {
  if (t == null) return '0';
  if (typeof t.toMillis === 'function') return String(t.toMillis());
  if (typeof t.seconds === 'number') return String(t.seconds * 1000);
  return String(t);
}

function mapDeliveryDocs(docs: any[]): Delivery[] {
  return docs.map((d) => {
    const finalImageSrc = CATALOG_PAPERNAME_TO_IMAGE(d.paperName, d.imageSrc);
    return { ...d, imageSrc: finalImageSrc, src: resolveImage(finalImageSrc) };
  });
}

// ── Real-time listener for deliveries ────────────────────────────────────────
// Customers may only read their own deliveries, and the read rule is based on
// `uid`, so a customer query must be filtered by uid (an unfiltered query is
// rejected and leaves the list empty). Admins read everything unfiltered.
//
// Customers: a history re-download costs one read per delivery ever made, on
// EVERY open. Instead we watch only the cheap parent doc `deliveries/{phone}`
// (its `updatedAt` moves on every add) and re-run the heavy sub-collection query
// only when that stamp actually changed — serving the previous results from the
// device cache in the meantime (0 server reads).
let deliveriesUnsubscribe: (() => void) | null = null;

function startDeliveriesListener(user: User | null) {
  if (deliveriesUnsubscribe) {
    deliveriesUnsubscribe();
    deliveriesUnsubscribe = null;
  }
  // Vendors have no deliveries and the vendor dashboard never reads them, so
  // skip the query (it would return nothing yet cost a minimum of 1 read/open).
  if (user?.isVendor) {
    deliveries = [];
    notify();
    return;
  }
  const uid = getAuthInstance()?.currentUser?.uid || null;
  const isAdmin = !!user?.isAdmin;
  if (!isAdmin && (!uid || !user)) {
    deliveries = [];
    notify();
    return;
  }

  // Admins need the whole subscription set, but a full download costs one read
  // per subscription on EVERY open — so it is change-gated (startAdminDeliveries).
  if (isAdmin) {
    startAdminDeliveries();
    return;
  }

  // Customer: change-gated.
  const phone = user!.phone;
  const myUid = uid!;
  // True once we hold a trustworthy local copy of the list (served from the
  // device cache or fetched). Guards against a cleared/evicted device cache:
  // without a local copy we must download even when the stamp looks unchanged.
  let deliveriesKnown = false;

  // 1. Show the last-downloaded history immediately (device cache, 0 reads),
  //    then start watching the parent doc; re-download only when its stamp moved.
  fetchDeliveriesFromCache(myUid)
    .then((docs) => {
      if (docs.length) {
        deliveries = mapDeliveryDocs(docs);
        deliveriesKnown = true;
        notify();
      }
    })
    .catch(() => {})
    .finally(() => {
      try {
        deliveriesUnsubscribe = listenDeliveriesStamp(phone, (stamp) => {
          getCachedHistoryStamp('deliveries', phone)
            .then(async (previous) => {
              if (previous === stamp && deliveriesKnown) return; // unchanged → local list is current
              try {
                const docs = await fetchDeliveries(myUid);
                deliveries = mapDeliveryDocs(docs);
                deliveriesKnown = true;
                notify();
                await setCachedHistoryStamp('deliveries', phone, stamp);
              } catch (e) {
                console.warn('[Store] fetchDeliveries failed:', e);
              }
            })
            .catch(() => {});
        });
      } catch (e) {
        console.warn('[Store] listenDeliveriesStamp failed:', e);
      }
    });
}

// ── Admin deliveries: change-gated (device cache + cheap count probe) ─────────
// The admin's Overview (active subs, revenue) and the Deliveries/Payments tabs
// need the whole subscription list. Downloading all of it cost one read per
// subscription on EVERY open, so it is gated the same way as a customer history:
//   1. show the last-downloaded list from the device cache (0 server reads),
//   2. read only the subscription COUNT (a Firestore aggregation, ≈1 read per
//      1,000 docs),
//   3. re-download the full list only when the count changed (a new
//      subscription, or a deleted customer), or on the very first run.
// If the count probe fails (e.g. offline), we fall back to the original live
// full read so the admin never sees stale or empty data.
const ADMIN_DELIVERIES_STAMP = '__admin__';
const ADMIN_DELIVERIES_THROTTLE_MS = 2 * 60 * 1000; // in-session re-check gap
let adminDeliveriesLoading = false;
let adminDeliveriesCheckedAt = 0;

function probeAdminDeliveries(known: boolean) {
  if (adminDeliveriesLoading) return;
  adminDeliveriesLoading = true;
  adminDeliveriesCheckedAt = Date.now();
  fetchDeliveriesCount()
    .then(async (count) => {
      const stamp = String(count);
      const previous = known ? await getCachedHistoryStamp('deliveries', ADMIN_DELIVERIES_STAMP) : null;
      if (known && previous === stamp) return; // unchanged → the local list is current
      const docs = await fetchAllDeliveries();
      deliveries = mapDeliveryDocs(docs);
      notify();
      await setCachedHistoryStamp('deliveries', ADMIN_DELIVERIES_STAMP, stamp);
    })
    .catch((e) => {
      // Aggregation unavailable → keep the original behaviour: one live read of
      // the whole set, so the admin still gets accurate, real-time data.
      console.warn('[Store] admin deliveries count failed, using live read:', e);
      try {
        deliveriesUnsubscribe = listenDeliveries((docs) => {
          deliveries = mapDeliveryDocs(docs);
          notify();
        });
      } catch {}
    })
    .finally(() => {
      adminDeliveriesLoading = false;
    });
}

function startAdminDeliveries() {
  let known = false;
  // 1. Paint the last-downloaded list instantly (0 server reads).
  fetchAllDeliveriesFromCache()
    .then((docs) => {
      if (!docs.length) return;
      deliveries = mapDeliveryDocs(docs);
      known = true;
      notify();
    })
    .catch(() => {})
    .finally(() => probeAdminDeliveries(known));
}

// Customers: re-download the payments list only when the user doc's
// `paymentsChanged` stamp differs from the last one we downloaded. Called from
// the user-doc listener (which already fetches the doc for bills, so this is
// free of extra reads) whenever a new snapshot arrives.
async function refreshCustomerPayments(phone: string, stamp: string) {
  const myUid = currentPaymentsUid;
  if (!myUid) return;
  try {
    const previous = await getCachedHistoryStamp('payments', phone);
    if (previous === stamp && customerPaymentsKnown) return; // unchanged → local list is current
    const docs = await fetchPayments(myUid);
    payments = docs;
    customerPaymentsKnown = true;
    notify();
    await setCachedHistoryStamp('payments', phone, stamp);
  } catch (e) {
    console.warn('[Store] fetchPayments failed:', e);
  }
}

function startPaymentsListener(user: User | null) {
  if (paymentsUnsubscribe) {
    paymentsUnsubscribe();
    paymentsUnsubscribe = null;
  }
  resetAdminPayments();
  currentPaymentsUid = null;
  customerPaymentsKnown = false;
  if (!user) {
    payments = [];
    notify();
    return;
  }
  // Vendors settle up through the admin, not the customer payments collection,
  // and the dashboard never reads it — skip the query (min 1 read otherwise).
  if (user.isVendor) {
    payments = [];
    notify();
    return;
  }
  const uid = getAuthInstance()?.currentUser?.uid || null;

  // Admins read ONE month at a time (the Payments tab is month-scoped), so an
  // open no longer pays for every payment ever made. Older months load when the
  // admin navigates to them, and a customer's history loads when opened.
  if (user.isAdmin) {
    startAdminPaymentsMonth(currentMonthKey());
    return;
  }

  if (!uid) {
    payments = [];
    notify();
    return;
  }

  // Customer: change-gated. Show the cached list instantly, then let the user-doc
  // listener drive a refresh when the payments stamp moves.
  currentPaymentsUid = uid;
  fetchPaymentsFromCache(uid)
    .then((docs) => {
      if (docs.length) {
        payments = docs;
        customerPaymentsKnown = true;
        notify();
      }
    })
    .catch(() => {});
}

// ── Real-time listener for the logged-in customer's own Firestore doc ─────────
// This ensures bills added by admin appear in the customer app without re-login.
let userDocUnsubscribe: (() => void) | null = null;

function startUserListener(user: User | null) {
  if (userDocUnsubscribe) {
    userDocUnsubscribe();
    userDocUnsubscribe = null;
  }
  // Only listen for regular customers (not admin, not vendor)
  if (!user || user.isAdmin || user.isVendor) return;
  try {
    userDocUnsubscribe = listenUser(user.phone, (doc, fromCache) => {
      if (!doc || !currentUser) return;
      // Merge fresh Firestore fields (bills, approvalStatus, etc.) into currentUser
      currentUser = {
        ...currentUser,
        customerKind: doc.customerKind ?? currentUser.customerKind,
        approvalStatus: doc.approvalStatus ?? currentUser.approvalStatus,
        bills: (doc as any).bills,
        paymentHistory: (doc as any).paymentHistory,
        // Keep the local flag in sync: without this the badge stayed on and the
        // "clear" write below re-fired on every store update.
        hasNewBill: (doc as any).hasNewBill ?? currentUser.hasNewBill,
      } as any;
      // Gated payments refresh: this doc carries the `paymentsChanged` stamp the
      // payment writers bump only on an actual change, so we re-download the
      // payments list only then (skipping stale device-cache replays).
      if (!fromCache) {
        refreshCustomerPayments(user.phone, stampKey((doc as any).paymentsChanged));
      }
      notify();
    });
  } catch (e) {
    console.warn('[Store] listenUser failed:', e);
  }
}

// ── Papers: change-gated hydration (avoids re-downloading the catalog) ────────
// Every launch used to pull the whole `newspapers` collection TWICE (~88 reads):
// once through the live listener and once through seedPapers(). The catalog is
// bundled in the app, so instead we:
//   1. show the bundled catalog instantly (0 network reads),
//   2. hydrate from the on-device Firestore cache (0 server reads),
//   3. read ONE tiny version doc; only when it changed do we download the catalog.
function applyPaperDocs(docs: NewspaperDoc[]) {
  availablePapers = docs.map((d) => {
    const finalImageSrc = CATALOG_PAPERNAME_TO_IMAGE(d.name, d.imageSrc);
    return {
      id: d.id,
      name: d.name,
      language: d.language,
      category: (d as any).category ?? 'Paper',
      priceDay: d.priceDay,
      priceMonth: d.priceMonth,
      rating: d.rating,
      imageSrc: finalImageSrc,
      src: resolveImage(finalImageSrc),
    };
  });
  notify();
}

// Cheap catalog hydration shared by customers AND admins: bundled → device
// cache → ONE version read. The full catalog is downloaded only when the
// published version actually changed. `known` is true when the version read
// succeeded (so the server state is known) and the docs may therefore be
// trusted for an admin repair decision.
async function hydratePapersCheap(): Promise<{ docs: NewspaperDoc[]; known: boolean }> {
  let docs: NewspaperDoc[] = [];
  let known = false;
  let hadCache = false;
  // Reuse the device cache first (free, and works offline).
  try {
    const cached = await fetchPapersFromCache();
    if (cached.length) {
      applyPaperDocs(cached);
      docs = cached;
      hadCache = true;
    }
  } catch {}

  try {
    const remote = await getPapersVersion(); // 1 read
    const remoteKey = remote ?? '0';
    const local = await getCachedPapersVersion();
    known = true; // version read succeeded → the server state is known

    if (remote === null && hadCache) return { docs, known };     // nothing published yet → keep cache
    if (remoteKey === (local ?? 'null')) return { docs, known }; // version unchanged → 0 downloads

    const fresh = await fetchPapersFromServer();
    if (fresh.length) {
      applyPaperDocs(fresh);
      docs = fresh;
    }
    await setCachedPapersVersion(remoteKey);
  } catch (e) {
    console.warn('[Store] papers version check failed:', e);
  }
  return { docs, known };
}

// Guards the catalog repair seed so it runs at most once per app session.
let papersSeeded = false;

// Admin-only catalog repair. Runs at most once per session and only when the
// catalog is actually incomplete, so it never re-reads all ~44 docs for nothing.
function maybeSeedPapers(docs: NewspaperDoc[]) {
  if (papersSeeded) return;
  if (isCatalogComplete(docs)) return;
  papersSeeded = true;
  seedPapers().catch((e) => console.warn('[Store] seedPapers failed:', e?.code || e?.message));
}

async function hydratePapersForAdmin() {
  const { docs, known } = await hydratePapersCheap();
  if (known) {
    maybeSeedPapers(docs);
    return;
  }
  // Version read unavailable (e.g. settings/public rules not deployed yet).
  // Preserve the original behaviour: read the catalog once and repair it.
  try {
    const serverDocs = await fetchPapersFromServer();
    if (serverDocs.length) applyPaperDocs(serverDocs);
    maybeSeedPapers(serverDocs);
  } catch (e) {
    console.warn('[Store] papers read failed:', e);
  }
}

// Runs once per mode. Admins AND customers use the cheap cache + version-gated
// path; the admin's own catalog edits update the list optimistically (see the
// store API below), and the published version re-check on the Papers tab keeps
// the list current without re-downloading it on every app open. Vendors never
// browse the catalog, so they skip the version read entirely.
let papersHydratedMode: 'admin' | 'user' | 'vendor' | null = null;

function hydratePapers(user: User | null) {
  const mode: 'admin' | 'user' | 'vendor' = user?.isAdmin ? 'admin' : user?.isVendor ? 'vendor' : 'user';
  if (papersHydratedMode === mode) return;
  papersHydratedMode = mode;

  if (mode === 'admin') {
    hydratePapersForAdmin().catch((e) => console.warn('[Store] hydratePapers failed:', e));
    return;
  }
  // Vendors don't use the catalog; the bundled catalog already sits in memory.
  if (mode === 'vendor') return;
  hydratePapersCheap().catch((e) => console.warn('[Store] hydratePapers failed:', e));
}

// ── Vendors: only admins need the WHOLE list; a vendor needs only their own
//    document; a plain customer needs NONE (0 reads per open) ────────────────
let vendorsUnsubscribe: (() => void) | null = null;
let vendorsHydratedKey: 'admin' | 'vendor' | 'customer' | null = null;

function hydrateVendors(user: User | null) {
  const key: 'admin' | 'vendor' | 'customer' = user?.isAdmin
    ? 'admin'
    : user?.isVendor
    ? 'vendor'
    : 'customer';
  if (vendorsHydratedKey === key) return;
  vendorsHydratedKey = key;

  if (vendorsUnsubscribe) {
    vendorsUnsubscribe();
    vendorsUnsubscribe = null;
  }
  // A role change starts a fresh admin session: forget the previous load state.
  adminVendorsStarted = false;
  adminVendorsLoaded = false;

  // Admin: the full list is needed ONLY by the Vendors admin tab, so it is
  // downloaded lazily — when that tab opens (see attachVendorsListener). Opening
  // the admin app therefore costs 0 vendor reads.
  if (key === 'admin') {
    allVendors = [];
    return;
  }

  // Vendor: only their own document.
  if (key === 'vendor' && user?.vendorData?.id) {
    try {
      vendorsUnsubscribe = listenVendor(user.vendorData.id, (doc) => {
        if (!doc || !currentUser) return;
        currentUser = { ...currentUser, vendorData: doc };
        notify();
      });
    } catch (e) {
      console.warn('[Store] listenVendor failed:', e);
    }
    return;
  }

  // Customer: never download the vendors collection.
  allVendors = [];
}

// Lazy, change-gated download of the admin's vendor list — called when the
// Vendors tab opens. The list is painted from the device cache instantly
// (0 server reads), then a cheap document-count probe re-downloads the
// collection only when the vendor count actually changed. This removes the
// per-open full download (one read per vendor) and the live-listener tail (an
// echo read for every change, including the admin's own edits) while keeping
// the same on-screen list. Idempotent, safe to call on every mount.
const ADMIN_VENDORS_STAMP = '__admin__';
const ADMIN_VENDORS_DL_STAMP = '__admin_vendors_dl__'; // last automatic full download
const ADMIN_VENDORS_THROTTLE_MS = 5 * 60 * 1000; // in-session count re-check gap
// A full automatic list download is allowed at most once a day. A testing wave
// keeps changing the count, so without this the whole list could re-download
// many times in a day. A manual refresh (force) always bypasses this limit.
const ADMIN_VENDORS_AUTO_DL_MIN_MS = 24 * 60 * 60 * 1000;
let adminVendorsLoading = false;
let adminVendorsCheckedAt = 0;
let adminVendorsLoaded = false;
let adminVendorsStarted = false;

function probeAdminVendors(known: boolean, force = false) {
  if (adminVendorsLoading) return;
  adminVendorsLoading = true;
  adminVendorsCheckedAt = Date.now();
  fetchVendorsCount()
    .then(async (count) => {
      const stamp = String(count);
      const previous = known ? await getCachedHistoryStamp('vendors', ADMIN_VENDORS_STAMP) : null;
      if (known && previous === stamp) return; // unchanged → the local list is current
      // Count changed, so the list is stale. Rate-limit the costly full download
      // to once a day for automatic checks; a manual refresh (force) always runs.
      if (!force) {
        const lastDl = Number(await getCachedHistoryStamp('vendors', ADMIN_VENDORS_DL_STAMP)) || 0;
        if (Date.now() - lastDl < ADMIN_VENDORS_AUTO_DL_MIN_MS) return;
      }
      const docs = await fetchAllVendors();
      allVendors = docs;
      adminVendorsLoaded = true;
      notify();
      await setCachedHistoryStamp('vendors', ADMIN_VENDORS_STAMP, stamp);
      await setCachedHistoryStamp('vendors', ADMIN_VENDORS_DL_STAMP, String(Date.now()));
    })
    .catch((e) => {
      // Aggregation unavailable → keep the original behaviour: one live read of
      // the whole collection, so the admin still gets accurate, real-time data.
      console.warn('[Store] admin vendors count failed, using live listener:', e);
      try {
        vendorsUnsubscribe = listenVendors((docs) => {
          allVendors = docs;
          adminVendorsLoaded = true;
          notify();
        });
      } catch {}
    })
    .finally(() => {
      adminVendorsLoading = false;
    });
}

function attachVendorsListener() {
  if (vendorsHydratedKey !== 'admin') return; // only admins have the full list
  if (adminVendorsStarted) return;            // already started this session
  adminVendorsStarted = true;
  // 1. Paint the last-downloaded list instantly (0 server reads).
  fetchAllVendorsFromCache()
    .then((docs) => {
      if (!docs.length) return;
      allVendors = docs;
      adminVendorsLoaded = true;
      notify();
    })
    .catch(() => {})
    .finally(() => probeAdminVendors(allVendors.length > 0));
}

// ── Users: only admins need the WHOLE list (the Customers tab). A customer's
//    own profile arrives via its own doc listener; nobody else downloads it.
//    Same change-gated pattern as the vendors list above. ────────────────────
let adminUsersUnsub: (() => void) | null = null;
let usersHydratedKey: 'admin' | 'other' | null = null;
const ADMIN_USERS_STAMP = '__admin__';
const ADMIN_USERS_DL_STAMP = '__admin_users_dl__'; // last automatic full download
const ADMIN_USERS_THROTTLE_MS = 5 * 60 * 1000; // in-session count re-check gap
// A full automatic list download is allowed at most once a day. A testing wave
// keeps changing the count, so without this the whole list could re-download
// many times in a day. A manual refresh (force) always bypasses this limit.
const ADMIN_USERS_AUTO_DL_MIN_MS = 24 * 60 * 60 * 1000;
let adminUsersLoading = false;
let adminUsersCheckedAt = 0;
let adminUsersLoaded = false;
let adminUsersStarted = false;

function hydrateAdminUsers(user: User | null) {
  const key: 'admin' | 'other' = user?.isAdmin ? 'admin' : 'other';
  if (usersHydratedKey === key) return;
  usersHydratedKey = key;
  if (adminUsersUnsub) {
    adminUsersUnsub();
    adminUsersUnsub = null;
  }
  // A role change starts a fresh admin session: forget the previous load state.
  adminUsersStarted = false;
  adminUsersLoaded = false;
  // Only admins keep the whole list; it is downloaded lazily when the Customers
  // tab opens (see attachAdminUsersListener). Everyone else holds none.
  allUsers = [];
}

function probeAdminUsers(known: boolean, force = false) {
  if (adminUsersLoading) return;
  adminUsersLoading = true;
  adminUsersCheckedAt = Date.now();
  getUsersCount()
    .then(async (count) => {
      const stamp = String(count);
      const previous = known ? await getCachedHistoryStamp('users', ADMIN_USERS_STAMP) : null;
      if (known && previous === stamp) return; // unchanged → the local list is current
      // Count changed, so the list is stale. Rate-limit the costly full download
      // to once a day for automatic checks; a manual refresh (force) always runs.
      if (!force) {
        const lastDl = Number(await getCachedHistoryStamp('users', ADMIN_USERS_DL_STAMP)) || 0;
        if (Date.now() - lastDl < ADMIN_USERS_AUTO_DL_MIN_MS) return;
      }
      const docs = await listUsers();
      allUsers = docs;
      adminUsersLoaded = true;
      notify();
      await setCachedHistoryStamp('users', ADMIN_USERS_STAMP, stamp);
      await setCachedHistoryStamp('users', ADMIN_USERS_DL_STAMP, String(Date.now()));
    })
    .catch((e) => {
      // Aggregation unavailable → keep the original behaviour: one live read of
      // the whole collection so the admin still gets accurate, real-time data.
      console.warn('[Store] admin users count failed, using live listener:', e);
      try {
        adminUsersUnsub = listenUsers((docs) => {
          allUsers = docs as any;
          adminUsersLoaded = true;
          notify();
        });
      } catch {}
    })
    .finally(() => {
      adminUsersLoading = false;
    });
}

function attachAdminUsersListener() {
  if (usersHydratedKey !== 'admin') return; // only admins have the full list
  if (adminUsersStarted) return;            // already started this session
  adminUsersStarted = true;
  // 1. Paint the last-downloaded list instantly (0 server reads).
  listUsersFromCache()
    .then((docs) => {
      if (!docs.length) return;
      allUsers = docs;
      adminUsersLoaded = true;
      notify();
    })
    .catch(() => {})
    .finally(() => probeAdminUsers(allUsers.length > 0));
}

// ── App settings: only admins may read settings/app (it holds the UPI ids and
//    the admin identity list). For everyone else the read is DENIED by the
//    rules, so we simply never attempt it — the UI keeps its built-in defaults
//    exactly as it did when the denied read fell back to them. This removes a
//    dead request on every customer open. ────────────────────────────────────
let appSettingsUnsubscribe: (() => void) | null = null;
let appSettingsHydratedMode: 'admin' | 'user' | null = null;

function hydrateAppSettings(user: User | null) {
  const mode: 'admin' | 'user' = user?.isAdmin ? 'admin' : 'user';
  if (appSettingsHydratedMode === mode) return;
  appSettingsHydratedMode = mode;

  if (appSettingsUnsubscribe) {
    appSettingsUnsubscribe();
    appSettingsUnsubscribe = null;
  }
  if (mode !== 'admin') return;

  try {
    appSettingsUnsubscribe = listenAppSettings((settings, needsSeed) => {
      appSettings = settings;
      adminUsers = settings.admins;
      notify();
      // The listener already fetched settings/app, so only run the repair seed
      // when the doc is actually missing expected fields. Otherwise it would do a
      // second read of the same doc on every admin open for nothing.
      if (!settingsSeeded && needsSeed) {
        settingsSeeded = true;
        seedSettings().catch((e) => console.warn('[Store] seedSettings failed:', e?.code || e?.message));
      }
    });
  } catch (e) {
    console.warn('[Store] listenAppSettings failed:', e);
  }
}

// Guards the settings repair seed so it runs at most once per app session.
let settingsSeeded = false;

// ── Profile persistence: only write when the profile actually changed ─────────
// setUser() used to merge the whole profile into Firestore on EVERY app open,
// even when nothing changed. We now compare the profile against the fingerprint
// of the last one we wrote and skip the write when they match.
const PROFILE_FINGERPRINT_FIELDS = [
  'name', 'phone', 'address', 'customerKind', 'approvalStatus',
  'isVendor', 'email', 'contactedOwner', 'hasNewBill', 'sessionToken',
] as const;

function profileFingerprint(u: User | null): string {
  if (!u) return 'null';
  const out: Record<string, any> = {};
  for (const k of PROFILE_FINGERPRINT_FIELDS) out[k] = (u as any)[k] ?? null;
  return JSON.stringify(out);
}

// Two users are "the same" when their profile fields and admin status match.
// Used to skip duplicate listener setup (e.g. index + root layout both restore).
function isSameUser(a: User | null, b: User | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (!!a.isAdmin !== !!b.isAdmin) return false;
  return profileFingerprint(a) === profileFingerprint(b);
}

function persistProfile(persistable: User) {
  const fingerprint = profileFingerprint(persistable);
  getCachedProfileHash()
    .then(async (previous) => {
      if (previous === fingerprint) return; // nothing changed → 0 writes
      await saveUser(persistable as User);
      await setCachedProfileHash(fingerprint);
    })
    .catch(console.warn);
}

// ── Bootstrap: seed Firestore + start real-time listeners ────────────────────
async function bootstrap() {
  // ═══════════════════════════════════════════════════════════════════
  // STEP 1: START LISTENERS FIRST — critical!
  // Listeners must ALWAYS be attached even if seeding fails or rate-limits.
  // Otherwise the app stays stuck with static local data forever.
  // ═══════════════════════════════════════════════════════════════════
  try {
    startDeliveriesListener(currentUser);

    // NOTE: the catalog sync is deliberately NOT started here. At this point
    // currentUser is still null (the saved session has not been restored yet),
    // so we would sync the catalog as if this were a customer — a wasted read
    // for vendors and admins. setUser() runs the sync with the real role instead.

    hydrateAppSettings(currentUser);


    hydrateVendors(currentUser);
    hydrateAdminUsers(currentUser);
  } catch (e) {
    console.warn('[Store] Listener attach failed (continuing with local data):', e);
  }

  // ═══════════════════════════════════════════════════════════════════
  // STEP 2: START THE PAYMENTS LISTENER.
  // The admin settings/catalog repair seeds are no longer run eagerly here:
  // they now run from inside the settings/catalog live listeners, which already
  // fetch those documents, and only when the data actually needs repairing.
  // ═══════════════════════════════════════════════════════════════════
  startPaymentsListener(currentUser);
}

bootstrap();

// ── Public store API (unchanged — no imports in the app need to change) ───────
export const store = {
  getUser() {
    return currentUser;
  },

  setUser(user: User | null) {
    // Skip all work when the same user is set again (e.g. app/index.tsx and the
    // root layout both restore the session). Avoids duplicate listeners and a
    // duplicate profile write. Still notify so the UI re-renders.
    const unchanged = isSameUser(currentUser, user);
    currentUser = user;
    if (unchanged) {
      notify();
      return;
    }

    // Persist to Firestore in background (no await — non-blocking)
    if (user) {
      console.log('[Store] Setting user:', user.phone);
      // Never persist `isAdmin` to Firestore: it is a UI-only flag derived from
      // settings/app.adminUids. Writing it back let a stale local value silently
      // overwrite the authoritative flag (which caused the admin dashboard denial).
      const { isAdmin: _omitAdminFlag, ...persistableUser } = user;
      // Vendors live in the `vendors` collection, not `users`. Writing a profile
      // here would create a stray customer doc at users/{vendorPhone} (and could
      // clobber a real customer who shares that phone). Skip it for vendors.
      if (!user.isVendor) persistProfile(persistableUser as User);
      setSessionUser(user).catch((error) => {
        console.error('[Store] Failed to save session:', error);
      });
    } else {
      console.log('[Store] Clearing user');
      setSessionUser(null).catch(console.warn);
    }
    hydratePapers(user);
    hydrateVendors(user);
    hydrateAdminUsers(user);
    hydrateAppSettings(user);
    startDeliveriesListener(user);
    startPaymentsListener(user);
    startUserListener(user);
    notify();
  },

  getDeliveries() {
    return deliveries;
  },

  // Admin only: cheaply re-check the subscription count so a subscription made
  // while the app is open shows up without reopening. Throttled, and skipped
  // while a probe is already running. Pass `force` to bypass the throttle after
  // an admin action that changes the set (e.g. deleting a customer).
  refreshAdminDeliveries(force = false) {
    if (!currentUser?.isAdmin) return;
    if (adminDeliveriesLoading) return;
    if (!force && Date.now() - adminDeliveriesCheckedAt < ADMIN_DELIVERIES_THROTTLE_MS) return;
    probeAdminDeliveries(deliveries.length > 0);
  },

  getPapers() {
    return availablePapers;
  },

  // Admin only: re-check the published catalog version (1 read) and re-download
  // only when it changed. Called when the admin opens the Papers tab, so the
  // list stays current without paying for a full re-download on every app open.
  refreshPapers() {
    if (!currentUser?.isAdmin) return;
    hydratePapersForAdmin().catch((e) => console.warn('[Store] refreshPapers failed:', e));
  },

  addPaper(paper: Omit<Newspaper, 'id' | 'rating' | 'src'> & { imageKey?: string }) {
    const imageSrc = paper.imageKey ?? '';
    const category = paper.category ?? 'Paper';
    const tempId = `local-${Date.now()}`;
    const newPaperLocal: Newspaper = {
      id: tempId,
      name: paper.name,
      language: paper.language,
      category,
      priceDay: paper.priceDay,
      priceMonth: paper.priceMonth,
      rating: 4.5,
      imageSrc,
      src: resolveImage(imageSrc),
    };
    availablePapers = [...availablePapers, newPaperLocal];
    notify();
    fbAddPaper({
      name: paper.name,
      language: paper.language,
      category,
      priceDay: paper.priceDay,
      priceMonth: paper.priceMonth,
      rating: 4.5,
      imageSrc,
    })
      .then((firestoreId) => {
        availablePapers = availablePapers.map((p) => (p.id === tempId ? { ...p, id: firestoreId } : p));
        notify();
      })
      .catch(console.warn);
  },

  updatePaper(id: string, data: Partial<Omit<Newspaper, 'id' | 'src'>> & { imageKey?: string }) {
    const imageSrc = data.imageKey;
    const localData: Partial<Newspaper> = {
      name: data.name,
      language: data.language,
      category: data.category,
      priceDay: data.priceDay,
      priceMonth: data.priceMonth,
      rating: data.rating,
    };
    if (imageSrc !== undefined) {
      localData.imageSrc = imageSrc;
      localData.src = resolveImage(imageSrc);
    }
    availablePapers = availablePapers.map((p) => (p.id === id ? { ...p, ...localData } : p));
    notify();
    const fbData: any = { ...data };
    delete fbData.imageKey;
    if (imageSrc !== undefined) fbData.imageSrc = imageSrc;
    fbUpdatePaper(id, fbData).catch(console.warn);
  },

  deletePaper(id: string) {
    availablePapers = availablePapers.filter((p) => p.id !== id);
    notify();
    fbDeletePaper(id).catch(console.warn);
  },

  getAdminNumbers() {
    return adminUsers;
  },

  getAppSettings() {
    return appSettings;
  },

  updatePaymentSettings(data: Partial<Pick<AppSettingsDoc, 'paymentUpiId' | 'paymentUpiName' | 'paymentQrDataUrl'>>) {
    appSettings = { ...appSettings, ...data };
    notify();
    fbUpdatePaymentSettings(data).catch(console.warn);
  },

  addAdminNumber(phone: string, name: string) {
    const previous = adminUsers;
    if (!adminUsers.some(a => a.phone === phone)) {
      adminUsers = [...adminUsers, { name, phone }];
      notify();
    }
    // Roll the optimistic insert back if the write fails (e.g. that number has
    // no account yet, so there is no UID to grant).
    return fbAddAdminNumber(phone, name).catch((error) => {
      adminUsers = previous;
      notify();
      throw error;
    });
  },

  removeAdminNumber(phone: string) {
    adminUsers = adminUsers.filter((a) => a.phone !== phone);
    notify();
    fbRemoveAdminNumber(phone).catch(console.warn);
  },


  getPayments() {
    return payments;
  },

  // Admin: switch the selected month (called when the admin taps Prev/Next on
  // the Payments tab).
  setAdminPaymentsMonth(month: string) {
    if (!currentUser?.isAdmin) return;
    if (adminPaymentsMonth === month) return;
    startAdminPaymentsMonth(month);
    recomputeAdminPayments();
  },

  // Admin only: cheaply re-check the selected month's payment count so a payment
  // made while the app is open shows up without reopening. Throttled, and
  // skipped while a probe is already running. Pass `force` after an admin action
  // that changes the month (e.g. adding a payment or marking a bill Paid).
  refreshAdminPayments(force = false) {
    if (!currentUser?.isAdmin || !adminPaymentsMonth) return;
    if (adminPaymentsLoading) return;
    if (!force && Date.now() - adminPaymentsCheckedAt < ADMIN_PAYMENTS_THROTTLE_MS) return;
    probeAdminPaymentsMonth(adminPaymentsMonth, adminMonthPayments.length > 0);
  },

  // Admin only: locally reflect the `payments` row that mirrors a bill (see the
  // billing modal's syncBillPayment) — zero reads. Pass `row` to upsert the
  // Paid row, or null to remove it. No-op when the bill belongs to another month.
  applyBillPaymentRow(billId: string, forMonth: string, row: Omit<PaymentDoc, 'id'> | null) {
    if (!currentUser?.isAdmin || !adminPaymentsMonth) return;
    if (!forMonthMatches(forMonth, adminPaymentsMonth)) return;
    adminMonthPayments = adminMonthPayments.filter((p) => p.id !== billId);
    if (row) adminMonthPayments = [{ ...row, id: billId } as any, ...adminMonthPayments];
    recomputeAdminPayments();
  },

  // Admin: load a customer's full payment history on demand (called when the
  // admin opens that customer's billing view). Replaces the previous customer's
  // history (only one customer is viewed at a time) and merges with the month.
  loadCustomerPayments(phone: string) {
    if (!currentUser?.isAdmin || !phone) return;
    fetchPaymentsForCustomer(phone)
      .then((docs) => {
        adminCustomerPayments = docs;
        recomputeAdminPayments();
      })
      .catch((e) => console.warn('[Store] fetchPaymentsForCustomer failed:', e));
  },

  getAllVendors() {
    return allVendors;
  },

  // Admin only: starts the vendors download the first time the Vendors tab is
  // opened. No-op for customers/vendors and on repeat mounts.
  startVendorsListener() {
    attachVendorsListener();
  },

  // Admin only: cheaply re-check the vendor count so a vendor added/removed
  // while the app is open shows up without reopening. Throttled; pass `force`
  // after an admin action that changes the set.
  refreshAdminVendors(force = false) {
    if (!currentUser?.isAdmin) return;
    if (adminVendorsLoading) return;
    if (!force && Date.now() - adminVendorsCheckedAt < ADMIN_VENDORS_THROTTLE_MS) return;
    probeAdminVendors(allVendors.length > 0, force);
  },

  // Admin only: reflect one vendor's own edit locally (0 reads) so the Vendors
  // list updates instantly without a live listener or a full re-download.
  patchVendorLocal(id: string, patch: Partial<VendorDoc>) {
    if (!currentUser?.isAdmin) return;
    allVendors = allVendors.map((v) => (v.id === id ? { ...v, ...patch } : v));
    notify();
  },

  addVendorLocal(vendor: VendorDoc) {
    if (!currentUser?.isAdmin) return;
    allVendors = allVendors.some((v) => v.id === vendor.id)
      ? allVendors.map((v) => (v.id === vendor.id ? { ...v, ...vendor } : v))
      : [...allVendors, vendor];
    notify();
  },

  removeVendorLocal(id: string) {
    if (!currentUser?.isAdmin) return;
    allVendors = allVendors.filter((v) => v.id !== id);
    notify();
  },

  // Admin only: the whole customer list (Customers tab) — same change-gated
  // pattern as the vendors list above.
  getAllUsers() {
    return allUsers;
  },

  // True once the (lazily loaded) customer list has produced its first data.
  getAdminUsersLoaded() {
    return adminUsersLoaded;
  },

  // Admin only: starts the customer-list download the first time the Customers
  // tab is opened. No-op for customers/vendors and on repeat mounts.
  startAdminUsers() {
    attachAdminUsersListener();
  },

  // Admin only: cheaply re-check the customer count so a customer added/removed
  // while the app is open shows up without reopening. Throttled; pass `force`
  // after an admin action that changes the set.
  refreshAdminUsers(force = false) {
    if (!currentUser?.isAdmin) return;
    if (adminUsersLoading) return;
    if (!force && Date.now() - adminUsersCheckedAt < ADMIN_USERS_THROTTLE_MS) return;
    probeAdminUsers(allUsers.length > 0, force);
  },

  // Admin only: adopt lists that were ALREADY downloaded. The Maintenance
  // "Refresh Stats" tap reads users + vendors for its figures, so reusing that
  // same snapshot refreshes the customer/vendor lists with 0 extra reads. It is
  // also stamped as just-downloaded, so the automatic probe won't re-download.
  adoptAdminSnapshot(snapshot: { users?: any[]; vendors?: any[] }) {
    if (!currentUser?.isAdmin) return;
    const now = String(Date.now());
    const mapDocs = (arr: any[]) => arr.map((d: any) => (typeof d?.data === 'function' ? d.data() : d));
    if (snapshot.users) {
      allUsers = mapDocs(snapshot.users) as UserDoc[];
      adminUsersLoaded = true;
      void setCachedHistoryStamp('users', ADMIN_USERS_STAMP, String(allUsers.length));
      void setCachedHistoryStamp('users', ADMIN_USERS_DL_STAMP, now);
    }
    if (snapshot.vendors) {
      allVendors = mapDocs(snapshot.vendors) as VendorDoc[];
      adminVendorsLoaded = true;
      void setCachedHistoryStamp('vendors', ADMIN_VENDORS_STAMP, String(allVendors.length));
      void setCachedHistoryStamp('vendors', ADMIN_VENDORS_DL_STAMP, now);
    }
    notify();
  },

  // Admin only: reflect one customer's own edit locally (0 reads) so the
  // Customers list updates instantly without a live listener.
  patchUserLocal(phone: string, patch: Partial<UserDoc>) {
    if (!currentUser?.isAdmin) return;
    allUsers = allUsers.map((u) => (u.phone === phone ? { ...u, ...patch } : u));
    notify();
  },

  addUserLocal(user: UserDoc) {
    if (!currentUser?.isAdmin) return;
    allUsers = allUsers.some((u) => u.phone === user.phone)
      ? allUsers.map((u) => (u.phone === user.phone ? { ...u, ...user } : u))
      : [...allUsers, user];
    notify();
  },

  removeUserLocal(phone: string) {
    if (!currentUser?.isAdmin) return;
    allUsers = allUsers.filter((u) => u.phone !== phone);
    notify();
  },

  addPayment(payment: Omit<PaymentDoc, 'id'>, opts?: { docId?: string; uid?: string }) {
    const tempId = `local-${Date.now()}`;
    payments = [{ ...payment, id: tempId } as any, ...payments];
    notify();
    fbAddPayment(payment, opts)
      .then((realId) => {
        // Swap the optimistic row for the real one in the loaded month, so it
        // survives recomputes without a live month listener.
        if (adminPaymentsMonth && forMonthMatches(payment.forMonth, adminPaymentsMonth)) {
          const row = { ...payment, id: realId } as any;
          adminMonthPayments = [row, ...adminMonthPayments.filter((p) => p.id !== realId)];
          recomputeAdminPayments();
        }
      })
      .catch(console.warn);
  },

  updatePayment(id: string, data: Partial<Omit<PaymentDoc, 'id'>>) {
    payments = payments.map((p) => (p.id === id ? ({ ...p, ...data } as any) : p));
    // Keep the admin's source lists in sync so the next recompute (driven by the
    // live month listener) doesn't revert an edit made to an on-demand payment.
    adminMonthPayments = adminMonthPayments.map((p) => (p.id === id ? ({ ...p, ...data } as any) : p));
    adminCustomerPayments = adminCustomerPayments.map((p) => (p.id === id ? ({ ...p, ...data } as any) : p));
    notify();
    fbUpdatePayment(id, data).catch(console.warn);
  },

  getCalendarMarks() {
    return currentCalendarMarks;
  },

  setCalendarMark(dateKey: string, status: string) {
    if (currentCalendarMarks[dateKey] === status) {
      const next = { ...currentCalendarMarks };
      delete next[dateKey];
      currentCalendarMarks = next;
    } else {
      currentCalendarMarks = { ...currentCalendarMarks, [dateKey]: status };
    }
    notify();
  },

  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  notify() {
    listeners.forEach((listener) => listener());
  },
};
