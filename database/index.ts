/**
 * database/index.ts
 * Central export for all database modules.
 */

export { db } from './firebase';
export { listenDeliveries, addDelivery, seedDeliveries, listenDeliveriesStamp, fetchDeliveries, fetchDeliveriesFromCache, fetchAllDeliveries, fetchAllDeliveriesFromCache, fetchDeliveriesCount } from './deliveries';
export type { DeliveryDoc } from './deliveries';
export { saveUser, fetchUser, listUsers, listUsersFromCache, getUsersCount, listenUsers, getUsersStats, updateUser, deleteUser, listenUser, mutateBills, fetchPublicLoginLookup, findPublicLoginLookupByEmail, createPublicLoginLookup, deletePublicLoginLookup } from './users';
export type { UserDoc, PublicLoginLookupDoc } from './users';
export { listenPapers, addPaper, updatePaper, deletePaper, seedPapers, isCatalogComplete, fetchPapersFromServer, fetchPapersFromCache } from './papers';
export type { NewspaperDoc } from './papers';
export {
  listenAdminNumbers,
  listenAppSettings,
  updatePaymentSettings,
  addAdminNumber,
  removeAdminNumber,
  seedSettings,
  getPapersVersion,
  setPapersVersion,
} from './settings';
export type { AdminUserDoc, AppSettingsDoc } from './settings';
export { uploadNewspaperLogo, uploadImage, deleteImage } from './storageHelper';
export { listenPayments, listenPaymentsForMonth, addPayment, updatePayment, deletePayment, fetchPayments, fetchPaymentsFromCache, fetchPaymentsForCustomer, fetchPaymentsForMonth, fetchPaymentsForMonthFromCache, fetchPaymentsCountForMonth } from './payments';
export type { PaymentDoc } from './payments';
export {
  PAPERS_CATALOG,
  PAPERS_CATALOG_WITH_IDS,
} from './papers_catalog';
export type { CatalogEntry, CatalogCategory } from './papers_catalog';

export {
  saveVendor,
  fetchVendorById,
  fetchVendorByCode,
  fetchAllVendors,
  fetchAllVendorsFromCache,
  fetchVendorsCount,
  listenVendors,
  listenVendor,
  updateVendor,
  deleteVendor,
  createPublicVendorLookup,
  fetchPublicVendorLookup,
  deletePublicVendorLookup,
} from './vendors';
export type { VendorDoc, VendorPayment, PublicVendorLookupDoc } from './vendors';
