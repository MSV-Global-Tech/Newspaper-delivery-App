import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  Platform,
  TextInput,
  KeyboardAvoidingView,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { uploadImage } from '../../../database/storageHelper';
import { mutateBills, updateUser } from '../../../database/users';
import { store } from '../../../utils/store';
import { getErrorMessage } from '../../../utils/errorMessages';
import AdBanner from '../../../components/AdBanner';
import {
  FileText,
  CreditCard,
  UploadCloud,
  Clock,
  CheckCircle,
  ChevronDown,
  Receipt,
  X,
  Copy,
  Phone,
  QrCode,
} from 'lucide-react-native';

// Merchant UPI fallback used when settings/app is unreadable. Customers cannot
// read settings/app (it is admin-only), so these match the values baked into the
// app for the customer-facing bill payment screen.
const DEFAULT_UPI_ID = '9972505709@ibl';
const DEFAULT_UPI_NAME = 'Akhil KS';

// Helper function to format date from various formats
const formatBillDate = (dateInput: any): string => {
  if (!dateInput) return 'N/A';
  
  try {
    let date: Date;
    
    // If it's a Firestore Timestamp (has toDate), use it. Subscription rows only
    // carry `paidAt: <timestamp>`, so without this the receipt showed "N/A".
    if (typeof dateInput === 'object' && typeof dateInput.toDate === 'function') {
      date = dateInput.toDate();
    }
    // If it's a timestamp number
    else if (typeof dateInput === 'number') {
      date = new Date(dateInput);
    }
    // If it's already a Date object
    else if (dateInput instanceof Date) {
      date = dateInput;
    }
    // If it's a string, try to parse it
    else if (typeof dateInput === 'string') {
      // Try ISO format first
      date = new Date(dateInput);
      // If invalid, try other formats
      if (isNaN(date.getTime())) {
        // Try DD/MM/YYYY or DD-MM-YYYY
        const parts = dateInput.split(/[-/]/);
        if (parts.length === 3) {
          const [day, month, year] = parts;
          date = new Date(`${year}-${month}-${day}`);
        }
      }
    } else {
      return 'N/A';
    }
    
    // Check if date is valid
    if (isNaN(date.getTime())) {
      return 'N/A';
    }
    
    // Format as DD/MM/YYYY
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    
    return `${day}/${month}/${year}`;
  } catch (error) {
    console.error('Date formatting error:', error);
    return 'N/A';
  }
};

// Milliseconds since epoch for any date shape, so sorting is correct even for
// Firestore Timestamps (which new Date(...) cannot read directly).
const toTimeMs = (dateInput: any): number => {
  if (!dateInput) return 0;
  if (typeof dateInput === 'object' && typeof dateInput.toDate === 'function') {
    return dateInput.toDate().getTime();
  }
  if (typeof dateInput === 'object' && typeof dateInput.seconds === 'number') {
    return dateInput.seconds * 1000;
  }
  const t = new Date(dateInput).getTime();
  return isNaN(t) ? 0 : t;
};

export default function BillsScreen() {
  const [user, setUser] = useState(store.getUser() as any);
  const [bills, setBills] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [selectedBill, setSelectedBill] = useState<any>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [activeTab, setActiveTab] = useState<'unpaid' | 'history'>('unpaid');
  const [isPaymentAmountModalOpen, setIsPaymentAmountModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [billForPayment, setBillForPayment] = useState<any>(null);
  const [appSettings, setAppSettings] = useState<any>(null);
  // Bill whose QR/UPI payment sheet is open.
  const [payInfoBill, setPayInfoBill] = useState<any>(null);
  // Ensures the "clear new bill" write happens at most once per visit instead of
  // on every store update.
  const clearedBillFlag = useRef(false);

  useEffect(() => {
    // The store already runs the Firestore listeners for this user's document,
    // their payments and the app settings (see utils/store.ts). Starting our own
    // copies here meant every visit to this screen paid for those reads a second
    // time, so we only read the store's cached values and react to its updates.
    const sync = () => {
      const u = store.getUser() as any;
      setUser(u);
      if (u?.bills) setBills(u.bills);
      setPayments(store.getPayments() as any[]);
      setAppSettings(store.getAppSettings() as any);

      // Clear the hasNewBill flag when bills screen is opened (once per visit)
      if (u?.hasNewBill && u?.phone && !clearedBillFlag.current) {
        clearedBillFlag.current = true;
        updateUser(u.phone, { hasNewBill: false }).catch((error) => {
          // Allow a retry on the next store update if the write failed
          clearedBillFlag.current = false;
          console.error('[Bills] Failed to clear hasNewBill:', error);
        });
      }
    };

    sync();
    const unsubStore = store.subscribe(sync);

    return unsubStore;
  }, []);

  const unpaidBills = user ? bills.filter((b: any) => b.status !== 'Paid') : [];
  // A subscription payment is stored twice with the same id: as a bill in
  // user.bills AND as a payment in `payments`. Show it once — prefer the bill
  // and skip any payment whose id already appears there.
  const billIds = new Set(bills.map((b: any) => b.id));
  const paidBills = user ? [
    ...bills
      .filter((b: any) => b.status === 'Paid')
      .sort((a: any, b: any) => toTimeMs(b.paidAt || b.date) - toTimeMs(a.paidAt || a.date))
      .map((b: any) => ({
        ...b,
        source: 'bill',
      })),
    ...payments
      .filter((p: any) => p.status === 'Paid' && !billIds.has(p.id))
      .sort((a: any, b: any) => toTimeMs(b.createdAt) - toTimeMs(a.createdAt))
      .map((p: any) => ({
        id: p.id,
        month: p.forMonth,
        totalAmount: p.amount,
        paidAt: p.createdAt,
        status: 'Paid',
        source: 'payment',
        paperName: p.category === 'Newspaper' ? 'Newspaper Subscription' : p.category,
      }))
  ] : [];

  const showToast = (message: string) => {
    Alert.alert('Success', message);
  };

  // Merchant payment details. Falls back to the values baked into the app when
  // the admin-only settings doc is not readable (as it is for customers).
  const upiId: string = appSettings?.paymentUpiId || DEFAULT_UPI_ID;
  const upiName: string = appSettings?.paymentUpiName || DEFAULT_UPI_NAME;
  // The phone shown next to the UPI id is derived from the UPI id itself so the
  // QR, the UPI id and the number always stay in sync.
  const upiPhone: string = /^\d{10}$/.test(String(upiId).split('@')[0])
    ? String(upiId).split('@')[0]
    : '9972505709';

  // QR image (same renderer used elsewhere in the app) encoding the UPI payment
  // request with the bill amount. The customer scans it with any UPI app.
  const buildUpiQrUrl = (amount: any) =>
    `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(
      `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&am=${amount}&cu=INR&tn=${encodeURIComponent('Bill Payment')}`
    )}`;

  const copyValue = async (label: string, value: string) => {
    await Clipboard.setStringAsync(value);
    Alert.alert('Copied', `${label} copied.`);
  };

  const handleUploadScreenshot = async (bill: any) => {
    setBillForPayment(bill);
    setPaymentAmount(bill.totalAmount?.toString() || '');
    setIsPaymentAmountModalOpen(true);
  };

  const handleProcessPaymentUpload = async () => {
    // The amount comes from the bill itself — the customer cannot change it.
    const amount = Number(billForPayment?.totalAmount ?? 0);
    if (!billForPayment || !amount || amount <= 0) {
      Alert.alert('Invalid Bill', 'This bill has no valid amount. Please contact support.');
      return;
    }

    try {
      const { granted } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!granted) {
        Alert.alert('Permission needed', 'Please grant gallery permission to upload a screenshot.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.8,
      });
      if (result.canceled || !result.assets[0].uri) return;

      setIsUploading(true);
      const publicUrl = await uploadImage(result.assets[0].uri, `payment_screenshots/${user?.phone}_${Date.now()}.jpg`);

      await mutateBills(user?.phone, (list) =>
        list.map((b: any) =>
          b.id === billForPayment.id ? { ...b, paymentProof: publicUrl, paidAmount: amount } : b
        )
      );
      
      setIsPaymentAmountModalOpen(false);
      setPaymentAmount('');
      setBillForPayment(null);
      Alert.alert('Uploaded!', 'Screenshot sent. Admin will verify and mark your bill as paid.');
    } catch (e: any) {
      Alert.alert('Error', getErrorMessage(e, 'Upload failed. Please try again.'));
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>My Bills</Text>
        <Text style={styles.headerSub}>{user?.name || 'Loading...'}</Text>
      </View>

      {/* Tab Toggle */}
      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'unpaid' && styles.activeTab]}
          onPress={() => setActiveTab('unpaid')}
        >
          <Text style={[styles.tabText, activeTab === 'unpaid' && styles.activeTabText]}>
            Unpaid {unpaidBills.length > 0 ? `(${unpaidBills.length})` : ''}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'history' && styles.activeTab]}
          onPress={() => setActiveTab('history')}
        >
          <Text style={[styles.tabText, activeTab === 'history' && styles.activeTabText]}>
            History
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {activeTab === 'unpaid' && (
          <>
            {unpaidBills.length === 0 ? (
              <View style={styles.emptyContainer}>
                <CheckCircle size={48} color="#10B981" />
                <Text style={styles.emptyTitle}>All Caught Up! 🎉</Text>
                <Text style={styles.emptySub}>You have no pending bills right now.</Text>
              </View>
            ) : (
              unpaidBills.map((bill: any) => (
                <View key={bill.id} style={styles.billCard}>
                  {/* Bill Header */}
                  <View style={styles.billTopRow}>
                    <View>
                      <Text style={styles.billMonth}>{bill.month}</Text>
                      <Text style={styles.billDate}>
                        Issued: {new Date(bill.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </Text>
                    </View>
                    <View style={styles.amountBadge}>
                      <Text style={styles.amountText}>₹{bill.totalAmount}</Text>
                    </View>
                  </View>

                  {/* Items Preview */}
                  {(bill.items || []).map((item: any) => (
                    <View key={item.id} style={styles.itemRow}>
                      <Text style={styles.itemName}>{item.name}</Text>
                      <Text style={styles.itemAmount}>₹{item.amount}</Text>
                    </View>
                  ))}

                  <View style={styles.divider} />

                  {bill.paymentProof ? (
                    <View style={styles.pendingBadge}>
                      <Clock size={14} color="#B45309" />
                      <Text style={styles.pendingText}>Screenshot uploaded — Awaiting admin verification</Text>
                    </View>
                  ) : (
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={styles.payBtn}
                        onPress={() => setPayInfoBill(bill)}
                      >
                        <CreditCard size={15} color="#FFF" />
                        <Text style={styles.payBtnText}>Pay ₹{bill.totalAmount}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.uploadBtn}
                        onPress={() => handleUploadScreenshot(bill)}
                        disabled={isUploading}
                      >
                        <UploadCloud size={15} color="#2563EB" />
                        <Text style={styles.uploadBtnText}>{isUploading ? 'Uploading…' : 'Upload Screenshot'}</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <TouchableOpacity style={styles.viewBillBtn} onPress={() => setSelectedBill(bill)}>
                    <FileText size={14} color="#475569" />
                    <Text style={styles.viewBillText}>View Bill</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </>
        )}

        {activeTab === 'history' && (
          <>
            {paidBills.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Receipt size={48} color="#CBD5E1" />
                <Text style={styles.emptyTitle}>No History Yet</Text>
                <Text style={styles.emptySub}>Paid bills will show up here.</Text>
              </View>
            ) : (
              paidBills.map((bill: any) => (
                <View key={bill.id} style={[styles.billCard, styles.paidBillCard]}>
                  <View style={styles.billTopRow}>
                    <View>
                      <Text style={[styles.billMonth, { color: '#166534' }]}>
                        {bill.source === 'payment' ? bill.paperName : bill.month}
                      </Text>
                      <Text style={styles.billDate}>
                        Paid: {formatBillDate(bill.paidAt || bill.date)}
                      </Text>
                    </View>
                    <View style={[styles.amountBadge, { backgroundColor: '#DCFCE7' }]}>
                      <Text style={[styles.amountText, { color: '#15803D' }]}>₹{bill.totalAmount}</Text>
                    </View>
                  </View>
                  <View style={styles.paidRow}>
                    <CheckCircle size={16} color="#10B981" />
                    <Text style={styles.paidLabel}>
                      {bill.source === 'payment' ? 'Subscription Payment (Razorpay)' : 'Payment Verified by Admin'}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.viewBillBtn} onPress={() => setSelectedBill(bill)}>
                    <FileText size={14} color="#475569" />
                    <Text style={styles.viewBillText}>View Bill</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </>
        )}

        {/* Single banner, only when the current tab has content (keeps empty state clean) */}
        {((activeTab === 'unpaid' && unpaidBills.length > 0) || (activeTab === 'history' && paidBills.length > 0)) && <AdBanner />}
      </ScrollView>

      {/* Payment Amount Modal */}
      <Modal visible={isPaymentAmountModalOpen} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}
        >
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.15, shadowRadius: 16, elevation: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <CreditCard size={18} color="#2563EB" />
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>Enter Payment Amount</Text>
              </View>
              <TouchableOpacity
                style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' }}
                onPress={() => {
                  setIsPaymentAmountModalOpen(false);
                  setPaymentAmount('');
                  setBillForPayment(null);
                }}
              >
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={{ marginBottom: 16 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 }}>Amount Paid (₹)</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#FAFAFA', borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 48, gap: 10 }}>
                <Text style={{ fontSize: 18, fontWeight: '700', color: '#64748B', marginRight: 8 }}>₹</Text>
                <TextInput
                  style={{ flex: 1, fontSize: 14, fontWeight: '600', color: '#0F172A' }}
                  placeholder="0.00"
                  placeholderTextColor="#94A3B8"
                  value={paymentAmount}
                  editable={false}
                  keyboardType="decimal-pad"
                />
              </View>
              {billForPayment && (
                <Text style={{ fontSize: 12, color: '#64748B', marginTop: 8 }}>
                  Bill Amount: ₹{billForPayment.totalAmount}
                </Text>
              )}
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, paddingTop: 12 }}>
              <TouchableOpacity
                style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' }}
                onPress={() => {
                  setIsPaymentAmountModalOpen(false);
                  setPaymentAmount('');
                  setBillForPayment(null);
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#64748B' }}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{ flex: 2, height: 48, borderRadius: 14, backgroundColor: '#2563EB', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, shadowColor: '#2563EB', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 8, elevation: 4 }}
                onPress={handleProcessPaymentUpload}
                disabled={isUploading}
              >
                <Text style={{ fontSize: 15, fontWeight: '800', color: '#FFFFFF' }}>{isUploading ? 'Uploading...' : 'Upload Screenshot'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* UPI / QR Payment Sheet */}
      <Modal
        visible={!!payInfoBill}
        transparent
        animationType="slide"
        onRequestClose={() => setPayInfoBill(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.paySheet}>
            <View style={styles.paySheetHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <QrCode size={20} color="#2563EB" />
                <Text style={styles.paySheetTitle}>Pay ₹{payInfoBill?.totalAmount}</Text>
              </View>
              <TouchableOpacity style={styles.paySheetClose} onPress={() => setPayInfoBill(null)}>
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 4 }}>
              <View style={styles.payQrBox}>
                {payInfoBill ? (
                  <Image
                    source={{ uri: buildUpiQrUrl(payInfoBill.totalAmount) }}
                    style={styles.payQrImage}
                    resizeMode="contain"
                  />
                ) : null}
              </View>
              <Text style={styles.payQrHint}>
                Scan this QR with any UPI app (GPay / PhonePe / Paytm) to pay ₹{payInfoBill?.totalAmount}.
              </Text>

              <View style={styles.payDetailRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.payDetailLabel}>UPI ID</Text>
                  <Text style={styles.payDetailValue} selectable>{upiId}</Text>
                </View>
                <TouchableOpacity style={styles.payCopyBtn} onPress={() => copyValue('UPI ID', upiId)}>
                  <Copy size={14} color="#2563EB" />
                  <Text style={styles.payCopyText}>Copy</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.payDetailRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.payDetailLabel}>Phone Number</Text>
                  <Text style={styles.payDetailValue} selectable>{upiPhone}</Text>
                </View>
                <TouchableOpacity style={styles.payCopyBtn} onPress={() => copyValue('Phone number', upiPhone)}>
                  <Phone size={14} color="#2563EB" />
                  <Text style={styles.payCopyText}>Copy</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.payNote}>
                Pay to the UPI ID above, then tap “Upload Screenshot” so the admin can verify your payment.
              </Text>

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                <TouchableOpacity
                  style={[styles.payBtn, { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE' }]}
                  onPress={() => setPayInfoBill(null)}
                >
                  <Text style={[styles.payBtnText, { color: '#2563EB' }]}>Close</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.payBtn, { flex: 2 }]}
                  onPress={() => {
                    const b = payInfoBill;
                    setPayInfoBill(null);
                    if (b) handleUploadScreenshot(b);
                  }}
                >
                  <UploadCloud size={15} color="#FFF" />
                  <Text style={styles.payBtnText}>Upload Screenshot</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* DMart Style Bill Modal */}
      <Modal visible={!!selectedBill} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.receiptPaper}>
            {selectedBill && (
              <>
                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20 }}>
                  <Text style={styles.receiptHeader}>NEWSPAPER DELIVERY</Text>
                  <Text style={styles.receiptSubHeader}>TAX INVOICE</Text>
                  <Text style={styles.dashedLine}>----------------------------------------</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                    <Text style={styles.receiptMeta}>BILL NO: #{selectedBill.id.slice(-8).toUpperCase()}</Text>
                    <Text style={styles.receiptMeta}>DATE: {formatBillDate(selectedBill.date || selectedBill.createdAt || selectedBill.paidAt)}</Text>
                  </View>
                  <Text style={styles.receiptMeta}>CUSTOMER: {user?.name?.toUpperCase() || 'CUSTOMER'}</Text>
                  <Text style={styles.receiptMeta}>PHONE: {user?.phone || 'N/A'}</Text>
                  <Text style={styles.receiptMeta}>ADDRESS: {user?.address?.toUpperCase() || 'N/A'}</Text>
                  <Text style={styles.dashedLine}>----------------------------------------</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text style={[styles.receiptMeta, { fontWeight: '700' }]}>ITEM</Text>
                    <Text style={[styles.receiptMeta, { fontWeight: '700' }]}>AMOUNT</Text>
                  </View>
                  
                  {selectedBill.source === 'payment' ? (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 }}>
                      <Text style={styles.receiptMeta}>{selectedBill.paperName?.toUpperCase() || 'NEWSPAPER SUBSCRIPTION'}</Text>
                      <Text style={styles.receiptMeta}>₹{Number(selectedBill.amount).toFixed(2)}</Text>
                    </View>
                  ) : (
                    (selectedBill.items || []).map((item: any) => (
                      <View key={item.id} style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 }}>
                        <Text style={styles.receiptMeta}>{item.name.toUpperCase()}</Text>
                        <Text style={styles.receiptMeta}>₹{Number(item.amount).toFixed(2)}</Text>
                      </View>
                    ))
                  )}
                  
                  <Text style={styles.dashedLine}>----------------------------------------</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginVertical: 4 }}>
                    <Text style={[styles.receiptMeta, { fontSize: 16, fontWeight: '800' }]}>NET AMOUNT</Text>
                    <Text style={[styles.receiptMeta, { fontSize: 16, fontWeight: '800' }]}>₹{Number(selectedBill.totalAmount || selectedBill.amount).toFixed(2)}</Text>
                  </View>
                  <Text style={styles.dashedLine}>----------------------------------------</Text>
                  <Text style={[styles.receiptMeta, { textAlign: 'center', marginTop: 12, fontWeight: '700' }]}>*** THANK YOU ***</Text>
                  {selectedBill.source === 'payment' && (
                    <>
                      <Text style={[styles.receiptMeta, { textAlign: 'center', marginTop: 4, fontSize: 10 }]}>Payment ID: {selectedBill.txnId || 'N/A'}</Text>
                      <Text style={[styles.receiptMeta, { textAlign: 'center', marginTop: 4, fontSize: 10 }]}>Payment Method: {selectedBill.method?.toUpperCase() || 'RAZORPAY'}</Text>
                    </>
                  )}
                  {selectedBill.source !== 'payment' && (
                    <Text style={[styles.receiptMeta, { textAlign: 'center', marginTop: 4, fontSize: 10 }]}>Please pay via UPI on the main screen</Text>
                  )}
                </ScrollView>
                <View style={styles.receiptFooter}>
                  <TouchableOpacity style={styles.closeBtn} onPress={() => setSelectedBill(null)}>
                    <Text style={styles.closeBtnText}>CLOSE BILL</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 20,
  },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#FFFFFF' },
  headerSub: { fontSize: 13, color: '#94A3B8', marginTop: 2, fontWeight: '500' },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  tab: {
    paddingBottom: 12,
    paddingHorizontal: 4,
    marginRight: 24,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  activeTab: { borderBottomColor: '#2563EB' },
  tabText: { fontSize: 14, fontWeight: '600', color: '#64748B' },
  activeTabText: { color: '#2563EB' },
  scrollContent: { padding: 16, paddingBottom: 40 },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 80 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#334155', marginTop: 16, marginBottom: 6 },
  emptySub: { fontSize: 13, color: '#94A3B8', textAlign: 'center', paddingHorizontal: 32, lineHeight: 20 },
  billCard: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  paidBillCard: { borderColor: '#BBF7D0', backgroundColor: '#F0FDF4' },
  billTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  billMonth: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  billDate: { fontSize: 11, color: '#94A3B8', marginTop: 2, fontWeight: '500' },
  amountBadge: { backgroundColor: '#EFF6FF', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  amountText: { fontSize: 16, fontWeight: '800', color: '#2563EB' },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  itemName: { fontSize: 13, color: '#475569', fontWeight: '500' },
  itemAmount: { fontSize: 13, color: '#0F172A', fontWeight: '600' },
  divider: { height: 1, backgroundColor: '#F1F5F9', marginVertical: 12 },
  pendingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
  },
  pendingText: { fontSize: 12, color: '#92400E', fontWeight: '600', marginLeft: 8, flex: 1 },
  actionRow: { gap: 8, marginBottom: 10 },
  payBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    paddingVertical: 12,
    borderRadius: 10,
    gap: 8,
    flex: 1,
  },
  payBtnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  paySheet: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    maxHeight: '85%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
  },
  paySheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  paySheetTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  paySheetClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  payQrBox: {
    alignSelf: 'center',
    width: 220,
    height: 220,
    borderRadius: 16,
    backgroundColor: '#F8FAFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
  },
  payQrImage: { width: 200, height: 200 },
  payQrHint: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 16,
    lineHeight: 17,
  },
  payDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 10,
  },
  payDetailLabel: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  payDetailValue: { fontSize: 15, fontWeight: '800', color: '#1D4ED8', marginTop: 2, letterSpacing: 0.3 },
  payCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  payCopyText: { fontSize: 12, fontWeight: '800', color: '#2563EB' },
  payNote: { fontSize: 12, color: '#64748B', lineHeight: 17, marginTop: 4, marginBottom: 12 },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 8,
    flex: 1,
  },
  uploadBtnText: { color: '#2563EB', fontWeight: '600', fontSize: 13 },
  viewBillBtn: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'center', 
    marginTop: 12, 
    gap: 8,
    backgroundColor: '#F1F5F9',
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  viewBillText: { fontSize: 13, color: '#475569', fontWeight: '700' },
  paidRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  paidLabel: { fontSize: 13, color: '#15803D', fontWeight: '600' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  receiptPaper: {
    width: '100%',
    backgroundColor: '#FAFAFA', // Slight off-white paper color
    maxHeight: '80%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  receiptHeader: {
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
    color: '#000',
    letterSpacing: 1,
  },
  receiptSubHeader: {
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    color: '#374151',
    marginTop: 4,
    marginBottom: 8,
  },
  dashedLine: { 
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    color: '#9CA3AF',
    fontSize: 12,
    letterSpacing: 1,
    marginVertical: 6,
    textAlign: 'center',
  },
  receiptMeta: { 
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', 
    fontSize: 13, 
    color: '#111827', 
    marginBottom: 4,
    fontWeight: '600',
  },
  receiptFooter: {
    padding: 16,
    backgroundColor: '#F3F4F6',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  closeBtn: { backgroundColor: '#111827', padding: 14, borderRadius: 8, alignItems: 'center' },
  closeBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14, letterSpacing: 1 },
});
