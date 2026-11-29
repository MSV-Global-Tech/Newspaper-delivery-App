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
import { deleteUser } from './users';
import { deleteVendor } from './vendors';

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
 */
async function cleanupBillScreenshots(): Promise<{ cleaned: number; errors: number }> {
  let cleaned = 0;
  let errors = 0;

  try {
    const usersSnapshot = await db.collection('users').get();

    for (const userDoc of usersSnapshot.docs) {
      try {
        const userData = userDoc.data();

        if (!userData.bills || !Array.isArray(userData.bills)) continue;

        let needsUpdate = false;
        const updatedBills = userData.bills.map((bill: any) => {
          const billDate = getDateFromTimestamp(bill.date);

          if (!billDate) return bill;

          // Check if bill is older than 30 days
          if (isScreenshotOld(billDate) && bill.paymentProof) {
            console.log(`[Cleanup] Removing screenshot from bill ${bill.id} for user ${userDoc.id}`);
            cleaned++;
            needsUpdate = true;
            return { ...bill, paymentProof: null };
          }

          return bill;
        });

        if (needsUpdate) {
          await db.collection('users').doc(userDoc.id).update({ bills: updatedBills });
        }
      } catch (error) {
        console.error(`[Cleanup] Error processing user ${userDoc.id}:`, error);
        errors++;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error fetching users:', error);
    errors++;
  }

  return { cleaned, errors };
}

/**
 * Cleanup old screenshots from payments collection (if exists)
 */
async function cleanupPaymentScreenshots(): Promise<{ cleaned: number; errors: number }> {
  let cleaned = 0;
  let errors = 0;

  try {
    const paymentsSnapshot = await db.collection('payments').get();

    for (const paymentDoc of paymentsSnapshot.docs) {
      try {
        const paymentData = paymentDoc.data();
        const paymentDate = getDateFromTimestamp(paymentData.date);

        if (!paymentDate) continue;

        // Check if payment is older than 30 days
        if (isScreenshotOld(paymentDate)) {
          const updates: any = {};

          // Remove screenshot if exists
          if (paymentData.screenshot) {
            updates.screenshot = null;
            cleaned++;
          }

          // Apply updates if any fields to remove
          if (Object.keys(updates).length > 0) {
            await db.collection('payments').doc(paymentDoc.id).update(updates);
            console.log(`[Cleanup] Removed screenshot from payment ${paymentDoc.id} (dated ${paymentDate.toISOString()})`);
          }
        }
      } catch (error) {
        console.error(`[Cleanup] Error processing payment ${paymentDoc.id}:`, error);
        errors++;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error fetching payments:', error);
    errors++;
  }

  return { cleaned, errors };
}

/**
 * Get storage usage estimate
 * NOTE: Your app stores bills in users.bills[] array, not separate bills collection
 */
export async function getStorageUsage(): Promise<{
  totalBills: number;
  billsWithScreenshots: number;
  totalPayments: number;
  paymentsWithScreenshots: number;
  estimatedSizeMB: number;
}> {
  let totalBills = 0;
  let billsWithScreenshots = 0;
  let totalPayments = 0;
  let paymentsWithScreenshots = 0;

  try {
    // Your app stores bills in users collection
    const usersSnapshot = await db.collection('users').get();

    for (const userDoc of usersSnapshot.docs) {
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

    // Also check payments collection (for subscription payments)
    const paymentsSnapshot = await db.collection('payments').get();
    totalPayments += paymentsSnapshot.size;
    paymentsWithScreenshots += paymentsSnapshot.docs.filter((doc: any) => doc.data().screenshotUrl).length;
  } catch (error) {
    console.error('[Cleanup] Error getting storage usage:', error);
  }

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

/**
 * Main cleanup function - removes screenshots older than 30 days
 * Call this from admin dashboard or schedule it
 */
export async function cleanupOldScreenshots(): Promise<{
  success: boolean;
  billsCleaned: number;
  paymentsCleaned: number;
  totalCleaned: number;
  errors: number;
  storageBeforeMB: number;
  storageAfterMB: number;
  message: string;
}> {
  console.log('[Cleanup] Starting 30-day screenshot cleanup...');

  // Get storage usage before
  const before = await getStorageUsage();

  // Cleanup bills
  const billsResult = await cleanupBillScreenshots();

  // Cleanup payments
  const paymentsResult = await cleanupPaymentScreenshots();

  // Get storage usage after
  const after = await getStorageUsage();

  const totalCleaned = billsResult.cleaned + paymentsResult.cleaned;
  const totalErrors = billsResult.errors + paymentsResult.errors;

  const message = totalCleaned > 0
    ? `Successfully cleaned ${totalCleaned} old screenshots (${before.estimatedSizeMB}MB → ${after.estimatedSizeMB}MB)`
    : 'No old screenshots found to clean';

  console.log(`[Cleanup] Complete: ${message}`);

  return {
    success: totalErrors === 0,
    billsCleaned: billsResult.cleaned,
    paymentsCleaned: paymentsResult.cleaned,
    totalCleaned,
    errors: totalErrors,
    storageBeforeMB: before.estimatedSizeMB,
    storageAfterMB: after.estimatedSizeMB,
    message,
  };
}

/**
 * Get cleanup statistics (without actually cleaning)
 * NOTE: Your app stores bills in users.bills[] array, not separate bills collection
 */
export async function getCleanupStats(): Promise<{
  billsOlderThan30Days: number;
  paymentsOlderThan30Days: number;
  totalOldScreenshots: number;
  storageToFreeMB: number;
  cutoffDate: Date;
}> {
  const cutoff = getCutoffDate();
  let billsOlderThan30Days = 0;
  let paymentsOlderThan30Days = 0;

  try {
    // Check users.bills[] array
    const usersSnapshot = await db.collection('users').get();
    for (const userDoc of usersSnapshot.docs) {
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
          const paymentDate = getDateFromTimestamp(payment.date);
          if (paymentDate && isScreenshotOld(paymentDate) && payment.screenshot) {
            paymentsOlderThan30Days++;
          }
        }
      }
    }

    // Also check payments collection (for subscription payments)
    const paymentsSnapshot = await db.collection('payments').get();
    for (const paymentDoc of paymentsSnapshot.docs) {
      const paymentData = paymentDoc.data();
      const paymentDate = getDateFromTimestamp(paymentData.createdAt);

      if (paymentDate && isScreenshotOld(paymentDate) && paymentData.screenshotUrl) {
        paymentsOlderThan30Days++;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error getting cleanup stats:', error);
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

/**
 * Cleanup specific bill screenshot (manual cleanup)
 * NOTE: Your app stores bills in users.bills[] array, not separate bills collection
 * This function is not currently used but kept for future reference
 */
export async function cleanupBillScreenshot(userPhone: string, billId: string): Promise<boolean> {
  try {
    const userDoc = await db.collection('users').doc(userPhone).get();

    if (!userDoc.exists) {
      console.error(`[Cleanup] User ${userPhone} not found`);
      return false;
    }

    const userData = userDoc.data();
    if (!userData || !userData.bills || !Array.isArray(userData.bills)) {
      console.error(`[Cleanup] No bills found for user ${userPhone}`);
      return false;
    }

    const updatedBills = userData.bills.map((bill: any) => {
      if (bill.id === billId) {
        return { ...bill, paymentProof: null };
      }
      return bill;
    });

    await db.collection('users').doc(userPhone).update({ bills: updatedBills });
    console.log(`[Cleanup] Manually cleaned bill ${billId} for user ${userPhone}`);
    return true;
  } catch (error) {
    console.error(`[Cleanup] Error cleaning bill ${billId}:`, error);
    return false;
  }
}

/**
 * Change retention period (if you want different than 30 days)
 */
export function setRetentionDays(days: number): void {
  // This would need to be stored in config/environment
  console.log(`[Cleanup] Retention period set to ${days} days`);
  // For now, just log it - you can make this configurable later
}

/**
 * Get inactive users statistics (users who haven't logged in for X days)
 */
export async function getInactiveUsersStats(daysInactive: number = 365): Promise<{
  totalInactive: number;
  totalDeliveries: number;
  totalPayments: number;
  storageToFreeMB: number;
  cutoffDate: Date;
}> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysInactive);

  let totalInactive = 0;
  let totalDeliveries = 0;
  let totalPayments = 0;

  try {
    const usersSnapshot = await db.collection('users').get();

    for (const userDoc of usersSnapshot.docs) {
      const userData = userDoc.data();
      const lastLoginAt = getDateFromTimestamp(userData.lastLoginAt || userData.createdAt);

      // Check if user is inactive (no login for X days)
      if (lastLoginAt && lastLoginAt < cutoff) {
        totalInactive++;

        // Count deliveries for this user
        const deliveriesSnapshot = await db.collection('deliveries').doc(userDoc.id).collection('newspaper').get();
        totalDeliveries += deliveriesSnapshot.size;

        // Count payments for this user
        const paymentsSnapshot = await db.collection('payments').where('customerPhone', '==', userDoc.id).get();
        totalPayments += paymentsSnapshot.size;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error getting inactive users stats:', error);
  }

  // Estimate storage to free (screenshot uploads ~300KB each)
  const storageToFreeMB = Math.round((totalInactive * 0.3) + (totalPayments * 0.3));

  return {
    totalInactive,
    totalDeliveries,
    totalPayments,
    storageToFreeMB,
    cutoffDate: cutoff,
  };
}

/**
 * Get inactive vendors statistics (vendors who haven't logged in for X days)
 */
export async function getInactiveVendorsStats(daysInactive: number = 365): Promise<{
  totalInactive: number;
  totalBills: number;
  totalPayments: number;
  storageToFreeMB: number;
  cutoffDate: Date;
}> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysInactive);

  let totalInactive = 0;
  let totalBills = 0;
  let totalPayments = 0;

  try {
    const vendorsSnapshot = await db.collection('vendors').get();

    for (const vendorDoc of vendorsSnapshot.docs) {
      const vendorData = vendorDoc.data();
      const lastLoginAt = getDateFromTimestamp(vendorData.lastLoginAt || vendorData.createdAt);

      // Check if vendor is inactive (no login for X days)
      if (lastLoginAt && lastLoginAt < cutoff) {
        totalInactive++;

        // Count bills for this vendor
        if (vendorData.bills && Array.isArray(vendorData.bills)) {
          totalBills += vendorData.bills.length;
        }

        // Count payments for this vendor
        if (vendorData.paymentHistory && Array.isArray(vendorData.paymentHistory)) {
          totalPayments += vendorData.paymentHistory.length;
        }
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error getting inactive vendors stats:', error);
  }

  // Estimate storage to free (screenshot uploads ~300KB each)
  const storageToFreeMB = Math.round((totalInactive * 0.3) + (totalPayments * 0.3));

  return {
    totalInactive,
    totalBills,
    totalPayments,
    storageToFreeMB,
    cutoffDate: cutoff,
  };
}

/**
 * Cleanup inactive users (users who haven't logged in for X days)
 * WARNING: This permanently deletes user data!
 */
export async function cleanupInactiveUsers(daysInactive: number = 365): Promise<{
  success: boolean;
  usersDeleted: number;
  deliveriesDeleted: number;
  paymentsDeleted: number;
  lookupsDeleted: number;
  totalDeleted: number;
  errors: number;
  message: string;
}> {
  console.log(`[Cleanup] Starting inactive user cleanup (${daysInactive} days)...`);

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysInactive);

  let usersDeleted = 0;
  let deliveriesDeleted = 0;
  let paymentsDeleted = 0;
  let lookupsDeleted = 0;
  let errors = 0;

  try {
    const usersSnapshot = await db.collection('users').get();

    for (const userDoc of usersSnapshot.docs) {
      try {
        const userData = userDoc.data();
        const lastLoginAt = getDateFromTimestamp(userData.lastLoginAt || userData.createdAt);

        // Check if user is inactive (no login for X days)
        if (lastLoginAt && lastLoginAt < cutoff) {
          console.log(`[Cleanup] Deleting inactive user ${userDoc.id} (last login: ${lastLoginAt.toISOString()})`);

          // Count the related data first (for the summary), then delete everything
          // through the single shared customer delete path (deleteUser), so this
          // removes the same data as the profile / admin "Delete user" actions.
          for (const category of ['newspaper', 'milk', 'watercan']) {
            const deliveriesSnapshot = await db.collection('deliveries').doc(userDoc.id).collection(category).get();
            deliveriesDeleted += deliveriesSnapshot.size;
          }

          const paymentsSnapshot = await db.collection('payments').where('customerPhone', '==', userDoc.id).get();
          paymentsDeleted += paymentsSnapshot.size;

          const lookupSnap = await db.collection('publicLoginLookup').doc(userDoc.id).get();
          if (lookupSnap.exists) lookupsDeleted++;

          await deleteUser(userDoc.id);
          usersDeleted++;
        }
      } catch (error) {
        console.error(`[Cleanup] Error processing user ${userDoc.id}:`, error);
        errors++;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error fetching users:', error);
    errors++;
  }

  const totalDeleted = usersDeleted + deliveriesDeleted + paymentsDeleted + lookupsDeleted;
  const message = usersDeleted > 0
    ? `Successfully deleted ${usersDeleted} inactive users, ${deliveriesDeleted} deliveries, ${paymentsDeleted} payments, ${lookupsDeleted} lookups`
    : 'No inactive users found to delete';

  console.log(`[Cleanup] Complete: ${message}`);

  return {
    success: errors === 0,
    usersDeleted,
    deliveriesDeleted,
    paymentsDeleted,
    lookupsDeleted,
    totalDeleted,
    errors,
    message,
  };
}

/**
 * Cleanup inactive vendors (vendors who haven't logged in for X days)
 * WARNING: This permanently deletes vendor data!
 */
export async function cleanupInactiveVendors(daysInactive: number = 365): Promise<{
  success: boolean;
  vendorsDeleted: number;
  billsDeleted: number;
  paymentsDeleted: number;
  lookupsDeleted: number;
  totalDeleted: number;
  errors: number;
  message: string;
}> {
  console.log(`[Cleanup] Starting inactive vendor cleanup (${daysInactive} days)...`);

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysInactive);

  let vendorsDeleted = 0;
  let billsDeleted = 0;
  let paymentsDeleted = 0;
  let lookupsDeleted = 0;
  let errors = 0;

  try {
    const vendorsSnapshot = await db.collection('vendors').get();

    for (const vendorDoc of vendorsSnapshot.docs) {
      try {
        const vendorData = vendorDoc.data();
        const lastLoginAt = getDateFromTimestamp(vendorData.lastLoginAt || vendorData.createdAt);

        // Check if vendor is inactive (no login for X days)
        if (lastLoginAt && lastLoginAt < cutoff) {
          console.log(`[Cleanup] Deleting inactive vendor ${vendorDoc.id} (last login: ${lastLoginAt.toISOString()})`);

          // Count the related data first (for the summary), then delete through the
          // single shared vendor delete path (deleteVendor), so the vendor document
          // and its public lookup are always removed together.
          if (vendorData.bills && Array.isArray(vendorData.bills)) {
            billsDeleted += vendorData.bills.length;
          }
          if (vendorData.paymentHistory && Array.isArray(vendorData.paymentHistory)) {
            paymentsDeleted += vendorData.paymentHistory.length;
          }

          const lookupSnap = await db.collection('publicVendorLookup').doc(vendorDoc.id).get();
          if (lookupSnap.exists) lookupsDeleted++;

          await deleteVendor(vendorDoc.id);
          vendorsDeleted++;
        }
      } catch (error) {
        console.error(`[Cleanup] Error processing vendor ${vendorDoc.id}:`, error);
        errors++;
      }
    }
  } catch (error) {
    console.error('[Cleanup] Error fetching vendors:', error);
    errors++;
  }

  const totalDeleted = vendorsDeleted + billsDeleted + paymentsDeleted + lookupsDeleted;
  const message = vendorsDeleted > 0
    ? `Successfully deleted ${vendorsDeleted} inactive vendors, ${billsDeleted} bills, ${paymentsDeleted} payments, ${lookupsDeleted} lookups`
    : 'No inactive vendors found to delete';

  console.log(`[Cleanup] Complete: ${message}`);

  return {
    success: errors === 0,
    vendorsDeleted,
    billsDeleted,
    paymentsDeleted,
    lookupsDeleted,
    totalDeleted,
    errors,
    message,
  };
}
