/**
 * Automatic Data Cleanup - 30 Day Retention Policy
 *
 * Automatically deletes screenshots older than 30 days to keep storage usage low.
 * This helps stay within Firebase free tier storage limits.
 *
 * Usage:
 * - Call cleanupOldScreenshots() from admin dashboard
 * - Set up to run weekly/monthly
 * - Can be automated with Cloud Functions (Blaze plan)
 */

import { db } from './firebase';
import { deleteImage } from './storageHelper';

const SCREENSHOT_RETENTION_DAYS = 30;

/**
 * Calculate the cutoff date (30 days ago)
 */
function getCutoffDate(): Date {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - SCREENSHOT_RETENTION_DAYS);
  return cutoff;
}

/**
 * Get date from various timestamp formats
 */
function getDateFromTimestamp(timestamp: any): Date | null {
  if (!timestamp) return null;

  // Handle Firestore Timestamp
  if (timestamp.toDate && typeof timestamp.toDate === 'function') {
    return timestamp.toDate();
  }

  // Handle ISO string
  if (typeof timestamp === 'string') {
    return new Date(timestamp);
  }

  // Handle milliseconds
  if (typeof timestamp === 'number') {
    return new Date(timestamp);
  }

  return null;
}

/**
 * Check if a screenshot is older than 30 days
 */
function isScreenshotOld(date: Date): boolean {
  const cutoff = getCutoffDate();
  return date < cutoff;
}

/**
 * Cleanup old screenshots from users.bills[] array
 * NOTE: Your app stores bills in users collection, not separate bills collection
 * Operates on an already-downloaded users snapshot so no extra read is needed.
 * Also deletes the actual image FILE from Storage (not just the Firestore link),
 * so the free-tier Storage quota is genuinely freed.
 */
async function cleanupBillScreenshots(users: any[]): Promise<{ cleaned: number; errors: number }> {
  let cleaned = 0;
  let errors = 0;

  for (const userDoc of users) {
    try {
      const userData = userDoc.data();

      if (!userData.bills || !Array.isArray(userData.bills)) continue;

      let needsUpdate = false;
      const urlsToDelete: string[] = [];
      const updatedBills = userData.bills.map((bill: any) => {
        const billDate = getDateFromTimestamp(bill.date);

        if (!billDate) return bill;

        // Check if bill is older than 30 days
        if (isScreenshotOld(billDate) && bill.paymentProof) {
          if (typeof bill.paymentProof === 'string') urlsToDelete.push(bill.paymentProof);
          cleaned++;
          needsUpdate = true;
          return { ...bill, paymentProof: null };
        }

        return bill;
      });

      if (needsUpdate) {
        // Delete the real files from Storage first — that is what frees space.
        for (const url of urlsToDelete) await deleteImage(url);
        await db.collection('users').doc(userDoc.id).update({ bills: updatedBills });
      }
    } catch (error) {
      console.error(`[Cleanup] Error processing user ${userDoc.id}:`, error);
      errors++;
    }
  }

  return { cleaned, errors };
}

/**
 * Cleanup old screenshots from users.paymentHistory[] array.
 * Same as bills: clears the link AND deletes the Storage file.
 */
async function cleanupUserPaymentScreenshots(users: any[]): Promise<{ cleaned: number; errors: number }> {
  let cleaned = 0;
  let errors = 0;

  for (const userDoc of users) {
    try {
      const userData = userDoc.data();

      if (!userData.paymentHistory || !Array.isArray(userData.paymentHistory)) continue;

      let needsUpdate = false;
      const urlsToDelete: string[] = [];
      const updatedHistory = userData.paymentHistory.map((payment: any) => {
        const paymentDate = getDateFromTimestamp(payment.date || payment.paidAt);

        if (!paymentDate) return payment;

        if (isScreenshotOld(paymentDate) && payment.screenshot) {
          if (typeof payment.screenshot === 'string') urlsToDelete.push(payment.screenshot);
          cleaned++;
          needsUpdate = true;
          return { ...payment, screenshot: null };
        }

        return payment;
      });

      if (needsUpdate) {
        for (const url of urlsToDelete) await deleteImage(url);
        await db.collection('users').doc(userDoc.id).update({ paymentHistory: updatedHistory });
      }
    } catch (error) {
      console.error(`[Cleanup] Error processing user payments ${userDoc.id}:`, error);
      errors++;
    }
  }

  return { cleaned, errors };
}

/**
 * Cleanup old screenshots from the payments collection (subscription payments).
 * Clears the link AND deletes the Storage file. Date comes from `createdAt`
 * (the field payments actually use), with a `date` fallback for old records.
 */
async function cleanupPaymentScreenshots(payments: any[]): Promise<{ cleaned: number; errors: number }> {
  let cleaned = 0;
  let errors = 0;

  for (const paymentDoc of payments) {
    try {
      const paymentData = paymentDoc.data();
      const paymentDate = getDateFromTimestamp(paymentData.createdAt || paymentData.date);

      if (!paymentDate) continue;

      // Check if payment is older than 30 days
      if (isScreenshotOld(paymentDate) && paymentData.screenshotUrl) {
        if (typeof paymentData.screenshotUrl === 'string') {
          await deleteImage(paymentData.screenshotUrl);
        }
        await db.collection('payments').doc(paymentDoc.id).update({ screenshotUrl: null });
        cleaned++;
        console.log(`[Cleanup] Removed screenshot from payment ${paymentDoc.id} (dated ${paymentDate.toISOString()})`);
      }
    } catch (error) {
      console.error(`[Cleanup] Error processing payment ${paymentDoc.id}:`, error);
      errors++;
    }
  }

  return { cleaned, errors };
}

/**
 * Cleanup old screenshots from the vendors collection: both
 * vendors.bills[].paymentProof and vendors.paymentHistory[].screenshot.
 * Deletes the Storage file and clears the link.
 */
async function cleanupVendorScreenshots(vendors: any[]): Promise<{ billsCleaned: number; paymentsCleaned: number; errors: number }> {
  let billsCleaned = 0;
  let paymentsCleaned = 0;
  let errors = 0;

  for (const vendorDoc of vendors) {
    try {
      const vendorData = vendorDoc.data();
      const updates: any = {};
      const urlsToDelete: string[] = [];

      // Bills → paymentProof
      if (Array.isArray(vendorData.bills)) {
        let billsChanged = false;
        const updatedBills = vendorData.bills.map((bill: any) => {
          const billDate = getDateFromTimestamp(bill.date);
          if (!billDate) return bill;
          if (isScreenshotOld(billDate) && bill.paymentProof) {
            if (typeof bill.paymentProof === 'string') urlsToDelete.push(bill.paymentProof);
            billsCleaned++;
            billsChanged = true;
            return { ...bill, paymentProof: null };
          }
          return bill;
        });
        if (billsChanged) updates.bills = updatedBills;
      }

      // Payment history → screenshot
      if (Array.isArray(vendorData.paymentHistory)) {
        let paymentsChanged = false;
        const updatedHistory = vendorData.paymentHistory.map((payment: any) => {
          const paymentDate = getDateFromTimestamp(payment.date);
          if (!paymentDate) return payment;
          if (isScreenshotOld(paymentDate) && payment.screenshot) {
            if (typeof payment.screenshot === 'string') urlsToDelete.push(payment.screenshot);
            paymentsCleaned++;
            paymentsChanged = true;
            return { ...payment, screenshot: null };
          }
          return payment;
        });
        if (paymentsChanged) updates.paymentHistory = updatedHistory;
      }

      if (Object.keys(updates).length > 0) {
        for (const url of urlsToDelete) await deleteImage(url);
        await db.collection('vendors').doc(vendorDoc.id).update(updates);
      }
    } catch (error) {
      console.error(`[Cleanup] Error processing vendor ${vendorDoc.id}:`, error);
      errors++;
    }
  }

  return { billsCleaned, paymentsCleaned, errors };
}

/**
 * A fully-loaded set of the three collections the Maintenance screen works with.
 * Passing this into the cleanup lets it reuse the data the screen ALREADY paid
 * for (0 extra reads) instead of downloading everything a second time.
 */
export type CleanupSnapshot = { users: any[]; payments: any[]; vendors: any[] };

/**
 * Download the collections the Maintenance screen needs, ONCE.
 * Every "Refresh Stats" figure is computed from these snapshots, so the screen
 * no longer downloads the same users/payments data three times in one tap.
 *
 * `includeVendors` is opt-in: the screenshot cleanup and the storage/cleanup
 * figures need vendor screenshots too, but the inactive-user flow does not, so
 * we avoid the extra vendor read there.
 */
async function fetchCleanupCollections(includeVendors = false): Promise<CleanupSnapshot> {
  try {
    const [usersSnapshot, paymentsSnapshot, vendorsSnapshot] = await Promise.all([
      db.collection('users').get(),
      db.collection('payments').get(),
      includeVendors ? db.collection('vendors').get() : Promise.resolve(null as any),
    ]);
    return {
      users: usersSnapshot.docs,
      payments: paymentsSnapshot.docs,
      vendors: vendorsSnapshot ? vendorsSnapshot.docs : [],
    };
  } catch (error) {
    console.error('[Cleanup] Error fetching collections:', error);
    return { users: [], payments: [], vendors: [] };
  }
}

type StorageUsage = {
  totalBills: number;
  billsWithScreenshots: number;
  totalPayments: number;
  paymentsWithScreenshots: number;
  estimatedSizeMB: number;
};

/**
 * Get storage usage estimate
 * NOTE: Your app stores bills in users.bills[] array, not separate bills collection
 */
function computeStorageUsage(users: any[], payments: any[], vendors: any[] = []): StorageUsage {
  let totalBills = 0;
  let billsWithScreenshots = 0;
  let totalPayments = 0;
  let paymentsWithScreenshots = 0;

  for (const userDoc of users) {
    const userData = userDoc.data();

    // Count bills from users.bills[] array
    if (userData.bills && Array.isArray(userData.bills)) {
      totalBills += userData.bills.length;
      billsWithScreenshots += userData.bills.filter((bill: any) => bill.paymentProof).length;
    }

    // Count payments from users.paymentHistory[] array
    if (userData.paymentHistory && Array.isArray(userData.paymentHistory)) {
      totalPayments += userData.paymentHistory.length;
      paymentsWithScreenshots += userData.paymentHistory.filter((payment: any) => payment.screenshot).length;
    }
  }

  // Vendors keep the same photo fields: bills[].paymentProof and
  // paymentHistory[].screenshot.
  for (const vendorDoc of vendors) {
    const vendorData = vendorDoc.data();

    if (vendorData.bills && Array.isArray(vendorData.bills)) {
      totalBills += vendorData.bills.length;
      billsWithScreenshots += vendorData.bills.filter((bill: any) => bill.paymentProof).length;
    }

    if (vendorData.paymentHistory && Array.isArray(vendorData.paymentHistory)) {
      totalPayments += vendorData.paymentHistory.length;
      paymentsWithScreenshots += vendorData.paymentHistory.filter((payment: any) => payment.screenshot).length;
    }
  }

  // Also check payments collection (for subscription payments)
  totalPayments += payments.length;
  paymentsWithScreenshots += payments.filter((doc: any) => doc.data().screenshotUrl).length;

  // Estimate: ~300KB per screenshot (actual size)
  const totalScreenshots = billsWithScreenshots + paymentsWithScreenshots;
  const estimatedSizeMB = Math.round((totalScreenshots * 300) / 1024);

  return {
    totalBills,
    billsWithScreenshots,
    totalPayments,
    paymentsWithScreenshots,
    estimatedSizeMB,
  };
}

export async function getStorageUsage(): Promise<StorageUsage> {
  const { users, payments, vendors } = await fetchCleanupCollections(true);
  return computeStorageUsage(users, payments, vendors);
}

/**
 * Main cleanup function - removes screenshots older than 30 days
 * Call this from admin dashboard or schedule it
 */
export async function cleanupOldScreenshots(snapshot?: CleanupSnapshot): Promise<{
  success: boolean;
  billsCleaned: number;
  paymentsCleaned: number;
  totalCleaned: number;
  errors: number;
  storageBeforeMB: number;
  storageAfterMB: number;
  storageUsageAfter: StorageUsage;
  cleanupStatsAfter: CleanupStats;
  message: string;
}> {
  console.log('[Cleanup] Starting 30-day screenshot cleanup...');

  // Reuse the lists the Maintenance screen ALREADY downloaded (0 reads), and
  // only fall back to a fresh download if none were handed in.
  const { users, payments, vendors } = snapshot ?? (await fetchCleanupCollections(true));

  // Get storage usage before
  const before = computeStorageUsage(users, payments, vendors);
  const statsBefore = computeCleanupStats(users, payments, getCutoffDate(), vendors);

  // Cleanup customer bills (users.bills[].paymentProof)
  const billsResult = await cleanupBillScreenshots(users);

  // Cleanup customer payment history (users.paymentHistory[].screenshot)
  const userPaymentsResult = await cleanupUserPaymentScreenshots(users);

  // Cleanup subscription payment docs (payments[].screenshotUrl)
  const paymentsResult = await cleanupPaymentScreenshots(payments);

  // Cleanup vendors (bills[].paymentProof + paymentHistory[].screenshot)
  const vendorResult = await cleanupVendorScreenshots(vendors);

  // Post-cleanup estimate, derived without a second full read: every screenshot
  // the storage estimate counts that the cleanup removed is subtracted here, so
  // the "after" number reflects the REAL files that were deleted from Storage.
  const after: StorageUsage = {
    ...before,
    billsWithScreenshots: Math.max(0, before.billsWithScreenshots - (billsResult.cleaned + vendorResult.billsCleaned)),
    paymentsWithScreenshots: Math.max(
      0,
      before.paymentsWithScreenshots - (userPaymentsResult.cleaned + paymentsResult.cleaned + vendorResult.paymentsCleaned),
    ),
  };
  after.estimatedSizeMB = Math.round(((after.billsWithScreenshots + after.paymentsWithScreenshots) * 300) / 1024);

  const billsCleaned = billsResult.cleaned + vendorResult.billsCleaned;
  const paymentsCleaned = userPaymentsResult.cleaned + paymentsResult.cleaned + vendorResult.paymentsCleaned;
  const totalCleaned = billsCleaned + paymentsCleaned;
  const totalErrors = billsResult.errors + userPaymentsResult.errors + paymentsResult.errors + vendorResult.errors;

  // Fresh cleanup figures so the screen can update WITHOUT another read: the
  // old screenshots we just handled are gone, so subtract them from the count.
  const statsAfter: CleanupStats = {
    ...statsBefore,
    billsOlderThan30Days: Math.max(0, statsBefore.billsOlderThan30Days - billsCleaned),
    paymentsOlderThan30Days: Math.max(0, statsBefore.paymentsOlderThan30Days - paymentsCleaned),
  };
  statsAfter.totalOldScreenshots = statsAfter.billsOlderThan30Days + statsAfter.paymentsOlderThan30Days;
  statsAfter.storageToFreeMB = Math.round((statsAfter.totalOldScreenshots * 300) / 1024);

  const message = totalCleaned > 0
    ? `Successfully cleaned ${totalCleaned} old screenshots (${before.estimatedSizeMB}MB → ${after.estimatedSizeMB}MB)`
    : 'No old screenshots found to clean';

  console.log(`[Cleanup] Complete: ${message}`);

  return {
    success: totalErrors === 0,
    billsCleaned,
    paymentsCleaned,
    totalCleaned,
    errors: totalErrors,
    storageBeforeMB: before.estimatedSizeMB,
    storageAfterMB: after.estimatedSizeMB,
    storageUsageAfter: after,
    cleanupStatsAfter: statsAfter,
    message,
  };
}

type CleanupStats = {
  billsOlderThan30Days: number;
  paymentsOlderThan30Days: number;
  totalOldScreenshots: number;
  storageToFreeMB: number;
  cutoffDate: Date;
};

/**
 * Get cleanup statistics (without actually cleaning)
 * NOTE: Your app stores bills in users.bills[] array, not separate bills collection
 */
function computeCleanupStats(users: any[], payments: any[], cutoff: Date, vendors: any[] = []): CleanupStats {
  let billsOlderThan30Days = 0;
  let paymentsOlderThan30Days = 0;

  // Check users.bills[] array
  for (const userDoc of users) {
    const userData = userDoc.data();

    if (userData.bills && Array.isArray(userData.bills)) {
      for (const bill of userData.bills) {
        const billDate = getDateFromTimestamp(bill.date);
        if (billDate && isScreenshotOld(billDate) && bill.paymentProof) {
          billsOlderThan30Days++;
        }
      }
    }

    if (userData.paymentHistory && Array.isArray(userData.paymentHistory)) {
      for (const payment of userData.paymentHistory) {
        const paymentDate = getDateFromTimestamp(payment.date || payment.paidAt);
        if (paymentDate && isScreenshotOld(paymentDate) && payment.screenshot) {
          paymentsOlderThan30Days++;
        }
      }
    }
  }

  // Vendors use the same photo fields, so count them too.
  for (const vendorDoc of vendors) {
    const vendorData = vendorDoc.data();

    if (vendorData.bills && Array.isArray(vendorData.bills)) {
      for (const bill of vendorData.bills) {
        const billDate = getDateFromTimestamp(bill.date);
        if (billDate && isScreenshotOld(billDate) && bill.paymentProof) {
          billsOlderThan30Days++;
        }
      }
    }

    if (vendorData.paymentHistory && Array.isArray(vendorData.paymentHistory)) {
      for (const payment of vendorData.paymentHistory) {
        const paymentDate = getDateFromTimestamp(payment.date);
        if (paymentDate && isScreenshotOld(paymentDate) && payment.screenshot) {
          paymentsOlderThan30Days++;
        }
      }
    }
  }

  // Also check payments collection (for subscription payments)
  for (const paymentDoc of payments) {
    const paymentData = paymentDoc.data();
    const paymentDate = getDateFromTimestamp(paymentData.createdAt || paymentData.date);

    if (paymentDate && isScreenshotOld(paymentDate) && paymentData.screenshotUrl) {
      paymentsOlderThan30Days++;
    }
  }

  const totalOldScreenshots = billsOlderThan30Days + paymentsOlderThan30Days;
  const storageToFreeMB = Math.round((totalOldScreenshots * 300) / 1024);

  return {
    billsOlderThan30Days,
    paymentsOlderThan30Days,
    totalOldScreenshots,
    storageToFreeMB,
    cutoffDate: cutoff,
  };
}

export async function getCleanupStats(): Promise<CleanupStats> {
  const { users, payments, vendors } = await fetchCleanupCollections(true);
  return computeCleanupStats(users, payments, getCutoffDate(), vendors);
}

/**
 * Load the Maintenance-tab figures (storage usage + cleanup stats) from a SINGLE
 * users read + SINGLE payments read (+ vendors). It also returns the raw
 * snapshot so the screenshot cleanup can reuse it with no extra reads.
 */
export async function getMaintenanceStats(): Promise<{
  storageUsage: StorageUsage;
  cleanupStats: CleanupStats;
  snapshot: CleanupSnapshot;
}> {
  const snapshot = await fetchCleanupCollections(true);
  const { users, payments, vendors } = snapshot;
  return {
    storageUsage: computeStorageUsage(users, payments, vendors),
    cleanupStats: computeCleanupStats(users, payments, getCutoffDate(), vendors),
    snapshot,
  };
}

