import React, { useState, useEffect } from 'react';
import {
  View, Text, Modal, TouchableOpacity, ScrollView, TextInput,
  StyleSheet, Alert, Platform, Image
} from 'react-native';
import { X, PlusCircle, CheckCircle, Clock, Search, Trash2, ChevronRight, Eye, Calendar } from 'lucide-react-native';
import { mutateBills } from '../database/users';
import { addPayment, deletePayment } from '../database/payments';
import DateTimePicker from '@react-native-community/datetimepicker';
import { store } from '../utils/store';
import { getErrorMessage } from '../utils/errorMessages';

interface AdminCustomerBillingModalProps {
  visible: boolean;
  customer: any;
  onClose: () => void;
}

export default function AdminCustomerBillingModal({ visible, customer, onClose }: AdminCustomerBillingModalProps) {
  const [view, setView] = useState<'bills' | 'generate' | 'edit'>('bills');
  const [billDate, setBillDate] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [billItems, setBillItems] = useState<{ id: string; name: string; amount: string }[]>([
    { id: Date.now().toString(), name: '', amount: '' }
  ]);
  const [showPaperPicker, setShowPaperPicker] = useState(false);
  const [pickerTargetId, setPickerTargetId] = useState<string | null>(null);
  const [paperSearch, setPaperSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [showScreenshotModal, setShowScreenshotModal] = useState(false);
  const [selectedScreenshotUrl, setSelectedScreenshotUrl] = useState<string | null>(null);
  const [selectedBillForScreenshot, setSelectedBillForScreenshot] = useState<any>(null);
  const [customerPapers, setCustomerPapers] = useState<string[]>([]);
  const [editingBill, setEditingBill] = useState<any>(null);
  const [editBillItems, setEditBillItems] = useState<{ id: string; name: string; amount: string }[]>([]);
  const [editBillDate, setEditBillDate] = useState(new Date());
  // Local mirror of this customer's bills so a create / edit / delete shows up
  // instantly (0 extra reads/writes). Seeded from the list snapshot when the
  // modal opens, then carried forward by each action below.
  const [bills, setBills] = useState<any[]>([]);

  // Get all papers and magazines from the store
  useEffect(() => {
    if (visible) {
      const papers = store.getPapers();
      const allPaperNames = papers.map(p => p.name).filter(Boolean);
      setCustomerPapers(allPaperNames);
    }
  }, [visible]);

  // Reset form when customer changes
  useEffect(() => {
    if (visible) {
      setView('bills');
      resetForm();
      setBills(customer?.bills || []);
    }
  }, [visible, customer?.phone]);

  if (!visible || !customer) return null;

  const resetForm = () => {
    setBillDate(new Date());
    setBillItems([{ id: Date.now().toString(), name: '', amount: '' }]);
  };

  const allBills: any[] = bills;
  const unpaidBills = allBills.filter((b: any) => b.status !== 'Paid');
  const paidBills = allBills.filter((b: any) => b.status === 'Paid');

  const totalAmount = billItems.reduce((sum, i) => sum + (parseFloat(i.amount) || 0), 0);

  const openPaperPicker = (id: string) => {
    setPickerTargetId(id);
    setPaperSearch('');
    setShowPaperPicker(true);
  };

  const selectPaper = (paper: string) => {
    if (pickerTargetId) {
      // Update either billItems or editBillItems based on current view
      if (view === 'edit') {
        setEditBillItems(prev => prev.map(i => i.id === pickerTargetId ? { ...i, name: paper } : i));
      } else {
        setBillItems(prev => prev.map(i => i.id === pickerTargetId ? { ...i, name: paper } : i));
      }
    }
    setShowPaperPicker(false);
    setPickerTargetId(null);
  };

  const handleDateChange = (event: any, selectedDate?: Date) => {
    setShowDatePicker(false);
    if (selectedDate) setBillDate(selectedDate);
  };

  const addBillItem = () => {
    setBillItems(prev => [...prev, { id: Date.now().toString(), name: '', amount: '' }]);
  };

  const removeBillItem = (id: string) => {
    if (billItems.length > 1) setBillItems(prev => prev.filter(i => i.id !== id));
  };

  const updateBillItem = (id: string, field: 'name' | 'amount', value: string) => {
    setBillItems(prev => prev.map(i => i.id === id ? { ...i, [field]: value } : i));
  };

  const handleGenerateBill = async () => {
    const validItems = billItems
      .filter(i => i.name.trim() && parseFloat(i.amount) > 0)
      .map(i => ({ id: i.id, name: i.name.trim(), amount: parseFloat(i.amount) }));
    if (validItems.length === 0) { Alert.alert('Error', 'Please add at least one item with a valid amount.'); return; }

    const formattedDate = billDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

    const newBill = {
      id: `bill_${Date.now()}`,
      month: formattedDate,
      date: billDate.toISOString(),
      items: validItems,
      totalAmount: validItems.reduce((s, i) => s + i.amount, 0),
      status: 'Unpaid',
    };

    try {
      setSaving(true);
      // Save the bill AND the "new bill" flag in ONE transaction, so the customer
      // is only ever notified about a bill that really exists (and vice versa).
      const next = await mutateBills(customer.phone, (list) => [newBill, ...list], { hasNewBill: true });
      // Reflect instantly in this modal AND in the admin's customer list (0 reads).
      setBills(next);
      store.patchUserLocal(customer.phone, { bills: next, hasNewBill: true });
      Alert.alert('Success', 'Bill created! Customer will see notification in their app.');
      resetForm();
      setView('bills');
    } catch (e: any) {
      Alert.alert('Error', getErrorMessage(e, 'Failed to create bill. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  // Keep the mirrored `payments` row in sync with a bill: created/updated when
  // the bill is Paid, removed when it is not. Uses the bill id as the document
  // id, so re-running overwrites instead of duplicating.
  const syncBillPayment = async (bill: any) => {
    const d = new Date(bill.date || Date.now());
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (bill.status === 'Paid') {
      await addPayment(
        {
          customerName: customer.name || '',
          customerPhone: customer.phone,
          amount: Number(bill.totalAmount) || 0,
          method: 'Bill',
          txnId: bill.id,
          status: 'Paid',
          forMonth: monthKey,
          category: 'Newspaper',
        },
        { docId: bill.id, uid: customer.uid || undefined }
      );
      // Reflect the row in the admin's loaded month without re-reading it.
      store.applyBillPaymentRow(bill.id, monthKey, {
        customerName: customer.name || '',
        customerPhone: customer.phone,
        amount: Number(bill.totalAmount) || 0,
        method: 'Bill',
        txnId: bill.id,
        status: 'Paid',
        forMonth: monthKey,
        category: 'Newspaper',
        createdAt: { seconds: Math.floor(Date.now() / 1000) } as any,
      });
    } else {
      await deletePayment(bill.id);
      store.applyBillPaymentRow(bill.id, monthKey, null);
    }
  };

  const handleTogglePaid = async (bill: any) => {
    const newStatus = bill.status === 'Paid' ? 'Unpaid' : 'Paid';
    Alert.alert(
      newStatus === 'Paid' ? 'Mark as Paid' : 'Mark as Unpaid',
      `Mark "${bill.month}" (₹${bill.totalAmount}) as ${newStatus}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: newStatus,
          onPress: async () => {
            setMarkingId(bill.id);
            try {
              const next = await mutateBills(customer.phone, (list) =>
                list.map((b: any) =>
                  b.id === bill.id
                    ? { ...b, status: newStatus, paidAt: newStatus === 'Paid' ? new Date().toISOString() : undefined }
                    : b
                )
              );
              // Reflect the status change instantly (0 reads) in this modal + list.
              setBills(next);
              store.patchUserLocal(customer.phone, { bills: next });
              // Mirror the money into the payments collection so the admin Payments
              // tab and monthly totals include bill payments, not just subscriptions.
              await syncBillPayment({ ...bill, status: newStatus });
            } catch (e: any) { Alert.alert('Error', getErrorMessage(e, 'Could not update the bill status. Please try again.')); }
            finally { setMarkingId(null); }
          }
        }
      ]
    );
  };

  const handleViewScreenshot = (screenshotUrl: string, bill: any) => {
    setSelectedScreenshotUrl(screenshotUrl);
    setSelectedBillForScreenshot(bill);
    setShowScreenshotModal(true);
  };

  const handleEditBill = (bill: any) => {
    const parsedDate = bill.date ? new Date(bill.date) : new Date();
    setEditingBill(bill);
    setEditBillDate(isNaN(parsedDate.getTime()) ? new Date() : parsedDate);
    setEditBillItems((bill.items || []).map((item: any) => ({
      id: item.id,
      name: item.name,
      amount: String(item.amount ?? '')
    })));
    setView('edit');
  };

  const handleSaveEditBill = async () => {
    if (!editingBill) return;
    
    const validItems = editBillItems
      .filter(i => i.name.trim() && parseFloat(i.amount) > 0)
      .map(i => ({ id: i.id, name: i.name.trim(), amount: parseFloat(i.amount) }));
    
    if (validItems.length === 0) {
      Alert.alert('Error', 'Please add at least one item with a valid amount.');
      return;
    }
    
    const formattedDate = editBillDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    
    const updatedBill = {
      ...editingBill,
      month: formattedDate,
      date: editBillDate.toISOString(),
      items: validItems,
      totalAmount: validItems.reduce((s, i) => s + i.amount, 0),
    };
    
    try {
      setSaving(true);
      const next = await mutateBills(customer.phone, (list) =>
        list.map((b: any) => (b.id === editingBill.id ? updatedBill : b))
      );
      // Reflect the edit instantly (0 reads) in this modal + list.
      setBills(next);
      store.patchUserLocal(customer.phone, { bills: next });
      // If the bill was already paid, refresh its money row too — otherwise an
      // edited amount (e.g. ₹300 → ₹500) would keep the old value in the totals.
      await syncBillPayment(updatedBill);
      Alert.alert('Success', 'Bill updated successfully!');
      setEditingBill(null);
      setView('bills');
    } catch (e: any) {
      Alert.alert('Error', getErrorMessage(e, 'Failed to update bill. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBill = async (bill: any) => {
    Alert.alert(
      'Delete Bill',
      `Are you sure you want to delete the bill for ${bill.month} (₹${bill.totalAmount})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const next = await mutateBills(customer.phone, (list) => list.filter((b: any) => b.id !== bill.id));
              // Reflect the removal instantly (0 reads) in this modal + list.
              setBills(next);
              store.patchUserLocal(customer.phone, { bills: next });
              // A paid bill also has a mirror row in `payments` (added when it was
              // marked Paid). Remove it too, otherwise that row survives and keeps
              // counting in the admin's monthly totals even though the bill is gone.
              if (bill.status === 'Paid') {
                await deletePayment(bill.id);
                const bd = new Date(bill.date || Date.now());
                store.applyBillPaymentRow(
                  bill.id,
                  `${bd.getFullYear()}-${String(bd.getMonth() + 1).padStart(2, '0')}`,
                  null
                );
              }
              Alert.alert('Deleted', 'Bill has been deleted.');
              setEditingBill(null);
              setView('bills');
            } catch (e: any) {
              Alert.alert('Error', 'Failed to delete bill.');
            }
          }
        }
      ]
    );
  };

  const filteredPapers = customerPapers.filter(p => p.toLowerCase().includes(paperSearch.toLowerCase()));

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={s.overlay}>
        <View style={s.sheet}>
          {/* Header */}
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={s.headerTitle}>{customer.name}</Text>
              <Text style={s.headerSub}>{customer.phone}</Text>
            </View>
            <TouchableOpacity style={s.closeBtn} onPress={onClose}>
              <X size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          {/* Top Action Row */}
          <View style={s.topActions}>
            <TouchableOpacity style={[s.topTab, view === 'bills' && s.topTabActive]} onPress={() => setView('bills')}>
              <Text style={[s.topTabTxt, view === 'bills' && s.topTabTxtActive]}>Bills</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.topTab, view === 'generate' && s.topTabActive]} onPress={() => setView('generate')}>
              <Text style={[s.topTabTxt, view === 'generate' && s.topTabTxtActive]}>+ New Bill</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
            {/* ── Bills View ── */}
            {view === 'bills' && (
              <>
                {/* Unpaid Bills */}
                <Text style={s.sectionLabel}>Active Bills</Text>
                {unpaidBills.length === 0 ? (
                  <Text style={s.emptyTxt}>No unpaid bills.</Text>
                ) : (
                  unpaidBills.map((bill: any, index: number) => (
                    <TouchableOpacity
                      key={bill.id}
                      style={[s.billRow, index > 0 && { marginTop: 10 }]}
                      onPress={() => handleEditBill(bill)}
                      onLongPress={() => handleDeleteBill(bill)}
                      activeOpacity={0.7}
                    >
                      <View style={[s.dot, { backgroundColor: '#EF4444' }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={s.billAmount}>₹{bill.totalAmount} <Text style={s.billMonthTxt}>({bill.month})</Text></Text>
                        <Text style={s.billMeta}>{(bill.items || []).length} item{(bill.items || []).length !== 1 ? 's' : ''} • Tap to edit • Long press to delete</Text>
                        {bill.paymentProof && (
                          <TouchableOpacity 
                            style={s.proofBadge} 
                            onPress={() => handleViewScreenshot(bill.paymentProof, bill)}
                            activeOpacity={0.7}
                          >
                            <Eye size={11} color="#B45309" />
                            <Text style={s.proofTxt}>View Payment Screenshot</Text>
                          </TouchableOpacity>
                        )}
                        <Text style={s.billStatusTxt}>Unpaid</Text>
                      </View>
                      <TouchableOpacity
                        style={s.markPaidBtn}
                        onPress={() => handleTogglePaid(bill)}
                        disabled={markingId === bill.id}
                      >
                        <CheckCircle size={14} color="#FFF" />
                        <Text style={s.markPaidTxt}>{markingId === bill.id ? '...' : 'Mark Paid'}</Text>
                      </TouchableOpacity>
                    </TouchableOpacity>
                  ))
                )}

                {/* Payment History — finalised records: view-only, screenshot kept */}
                <Text style={[s.sectionLabel, { marginTop: 20 }]}>Payment History</Text>
                {paidBills.length === 0 ? (
                  <Text style={s.emptyTxt}>No paid bills yet.</Text>
                ) : (
                  paidBills.map((bill: any, index: number) => (
                    <View
                      key={bill.id}
                      style={[s.billRow, { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }, index > 0 && { marginTop: 10 }]}
                    >
                      <View style={[s.dot, { backgroundColor: '#10B981' }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={[s.billAmount, { color: '#166534' }]}>₹{bill.totalAmount} <Text style={s.billMonthTxt}>({bill.month})</Text></Text>
                        <Text style={[s.billMeta, { color: '#15803D' }]}>
                          Paid: {bill.paidAt ? new Date(bill.paidAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}
                        </Text>
                        {bill.paymentProof && (
                          <TouchableOpacity
                            style={s.proofBadge}
                            onPress={() => handleViewScreenshot(bill.paymentProof, bill)}
                            activeOpacity={0.7}
                          >
                            <Eye size={11} color="#B45309" />
                            <Text style={s.proofTxt}>View Payment Screenshot</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <View style={s.paidBadge}>
                        <CheckCircle size={13} color="#065F46" />
                        <Text style={s.paidTxt}>Paid</Text>
                      </View>
                    </View>
                  ))
                )}
              </>
            )}

            {/* ── Generate Bill View ── */}
            {view === 'generate' && (
              <>
                <Text style={s.sectionLabel}>Billing Date</Text>
                <TouchableOpacity 
                  style={s.dateInput} 
                  onPress={() => setShowDatePicker(true)}
                  activeOpacity={0.7}
                >
                  <Calendar size={16} color="#2563EB" />
                  <Text style={s.dateText}>
                    {billDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </Text>
                </TouchableOpacity>
                {showDatePicker && (
                  <DateTimePicker
                    value={billDate}
                    mode="date"
                    display="default"
                    onChange={handleDateChange}
                  />
                )}

                <Text style={[s.sectionLabel, { marginTop: 12 }]}>Items</Text>
                {billItems.map((item, index) => (
                  <View key={item.id} style={s.itemRow}>
                    <TouchableOpacity style={[s.input, { flex: 2, marginRight: 8, justifyContent: 'center' }]} onPress={() => openPaperPicker(item.id)}>
                      <Text style={{ color: item.name ? '#0F172A' : '#94A3B8', fontSize: 14 }}>
                        {item.name || 'Select paper…'}
                      </Text>
                    </TouchableOpacity>
                    <TextInput
                      style={[s.input, { flex: 1, marginRight: 8 }]}
                      placeholder="₹ Amount"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numeric"
                      value={item.amount}
                      onChangeText={v => updateBillItem(item.id, 'amount', v)}
                    />
                    <TouchableOpacity onPress={() => removeBillItem(item.id)} style={s.removeBtn}>
                      <Trash2 size={16} color="#EF4444" />
                    </TouchableOpacity>
                  </View>
                ))}

                <TouchableOpacity style={s.addItemBtn} onPress={addBillItem}>
                  <PlusCircle size={16} color="#2563EB" />
                  <Text style={s.addItemTxt}>Add Another Item</Text>
                </TouchableOpacity>

                <View style={s.totalRow}>
                  <Text style={s.totalLabel}>Total Amount</Text>
                  <Text style={s.totalAmt}>₹{totalAmount.toFixed(2)}</Text>
                </View>

                <TouchableOpacity style={[s.generateBtn, saving && { opacity: 0.7 }]} onPress={handleGenerateBill} disabled={saving}>
                  <Text style={s.generateBtnTxt}>{saving ? 'Saving…' : 'Send Bill to Customer'}</Text>
                </TouchableOpacity>
              </>
            )}

            {/* ── Edit Bill View ── */}
            {view === 'edit' && editingBill && (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <Text style={s.sectionLabel}>Edit Bill</Text>
                  <TouchableOpacity onPress={() => { setEditingBill(null); setView('bills'); }}>
                    <X size={20} color="#64748B" />
                  </TouchableOpacity>
                </View>
                
                <Text style={s.sectionLabel}>Billing Date</Text>
                <TouchableOpacity 
                  style={s.dateInput} 
                  onPress={() => setShowDatePicker(true)}
                  activeOpacity={0.7}
                >
                  <Calendar size={16} color="#2563EB" />
                  <Text style={s.dateText}>
                    {editBillDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </Text>
                </TouchableOpacity>
                {showDatePicker && (
                  <DateTimePicker
                    value={editBillDate}
                    mode="date"
                    display="default"
                    onChange={(event, selectedDate) => {
                      setShowDatePicker(false);
                      if (selectedDate) setEditBillDate(selectedDate);
                    }}
                  />
                )}

                <Text style={[s.sectionLabel, { marginTop: 12 }]}>Items</Text>
                {editBillItems.map((item, index) => (
                  <View key={item.id} style={s.itemRow}>
                    <TouchableOpacity style={[s.input, { flex: 2, marginRight: 8, justifyContent: 'center' }]} onPress={() => {
                      setPickerTargetId(item.id);
                      setShowPaperPicker(true);
                    }}>
                      <Text style={{ color: item.name ? '#0F172A' : '#94A3B8', fontSize: 14 }}>
                        {item.name || 'Select paper…'}
                      </Text>
                    </TouchableOpacity>
                    <TextInput
                      style={[s.input, { flex: 1, marginRight: 8 }]}
                      placeholder="₹ Amount"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numeric"
                      value={item.amount}
                      onChangeText={v => setEditBillItems(prev => prev.map(i => i.id === item.id ? { ...i, amount: v } : i))}
                    />
                    <TouchableOpacity onPress={() => setEditBillItems(prev => prev.filter(i => i.id !== item.id))} style={s.removeBtn}>
                      <Trash2 size={16} color="#EF4444" />
                    </TouchableOpacity>
                  </View>
                ))}

                <TouchableOpacity style={s.addItemBtn} onPress={() => setEditBillItems(prev => [...prev, { id: Date.now().toString(), name: '', amount: '' }])}>
                  <PlusCircle size={16} color="#2563EB" />
                  <Text style={s.addItemTxt}>Add Another Item</Text>
                </TouchableOpacity>

                <View style={s.totalRow}>
                  <Text style={s.totalLabel}>Total Amount</Text>
                  <Text style={s.totalAmt}>₹{editBillItems.reduce((sum, i) => sum + (parseFloat(i.amount) || 0), 0).toFixed(2)}</Text>
                </View>

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                  <TouchableOpacity 
                    style={[s.generateBtn, { flex: 1, backgroundColor: '#EF4444' }, saving && { opacity: 0.7 }]} 
                    onPress={() => handleDeleteBill(editingBill)}
                    disabled={saving}
                  >
                    <Text style={s.generateBtnTxt}>Delete Bill</Text>
                  </TouchableOpacity>
                  <TouchableOpacity 
                    style={[s.generateBtn, { flex: 1 }, saving && { opacity: 0.7 }]} 
                    onPress={handleSaveEditBill}
                    disabled={saving}
                  >
                    <Text style={s.generateBtnTxt}>{saving ? 'Saving…' : 'Save Changes'}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>

      {/* Paper Picker Modal */}
      <Modal visible={showPaperPicker} transparent animationType="fade">
        <View style={s.pickerOverlay}>
          <View style={s.pickerSheet}>
            <View style={s.pickerHeader}>
              <Text style={s.pickerTitle}>All Papers & Magazines</Text>
              <TouchableOpacity onPress={() => setShowPaperPicker(false)}>
                <X size={20} color="#64748B" />
              </TouchableOpacity>
            </View>
            <View style={s.pickerSearch}>
              <Search size={15} color="#94A3B8" />
              <TextInput
                style={s.pickerSearchInput}
                placeholder="Search papers…"
                placeholderTextColor="#94A3B8"
                value={paperSearch}
                onChangeText={setPaperSearch}
                autoFocus
              />
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {customerPapers.length === 0 ? (
                <View style={{ padding: 32, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14, color: '#64748B', textAlign: 'center' }}>
                    No papers or magazines available.
                  </Text>
                </View>
              ) : (
                filteredPapers.map(paper => (
                  <TouchableOpacity key={paper} style={s.pickerItem} onPress={() => selectPaper(paper)}>
                    <Text style={s.pickerItemTxt}>{paper}</Text>
                    <ChevronRight size={16} color="#CBD5E1" />
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Screenshot Viewer Modal */}
      <Modal visible={showScreenshotModal} transparent animationType="fade">
        <View style={s.screenshotOverlay}>
          <View style={s.screenshotSheet}>
            <View style={s.screenshotHeader}>
              <Text style={s.screenshotTitle}>Payment Screenshot</Text>
              <TouchableOpacity onPress={() => setShowScreenshotModal(false)}>
                <X size={20} color="#64748B" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, alignItems: 'center' }}>
              {selectedScreenshotUrl && (
                <Image 
                  source={{ uri: selectedScreenshotUrl }} 
                  style={s.screenshotImage}
                  resizeMode="contain"
                />
              )}
              {selectedBillForScreenshot?.paidAmount && (
                <View style={s.paidAmountBadge}>
                  <Text style={s.paidAmountText}>Customer paid: ₹{selectedBillForScreenshot.paidAmount}</Text>
                </View>
              )}
            </ScrollView>
            <View style={s.screenshotFooter}>
              <TouchableOpacity 
                style={s.screenshotCloseBtn}
                onPress={() => setShowScreenshotModal(false)}
              >
                <Text style={s.screenshotCloseBtnText}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%', minHeight: '65%' },
  header: { flexDirection: 'row', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 13, color: '#64748B', marginTop: 2, fontWeight: '500' },
  closeBtn: { padding: 8, backgroundColor: '#F1F5F9', borderRadius: 20 },
  topActions: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  topTab: { paddingBottom: 12, marginRight: 20, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  topTabActive: { borderBottomColor: '#2563EB' },
  topTabTxt: { fontSize: 14, fontWeight: '600', color: '#64748B' },
  topTabTxtActive: { color: '#2563EB', fontWeight: '700' },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 },
  emptyTxt: { fontSize: 13, color: '#94A3B8', fontStyle: 'italic', marginBottom: 8 },
  billRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  billAmount: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  billMonthTxt: { fontSize: 12, color: '#6B7280', fontWeight: '500' },
  billMeta: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  billStatusTxt: { fontSize: 11, fontWeight: '600', color: '#DC2626', marginTop: 2 },
  proofBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF3C7', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, marginTop: 4, gap: 4, alignSelf: 'flex-start' },
  proofTxt: { fontSize: 10, color: '#92400E', fontWeight: '600' },
  markPaidBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#10B981', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, gap: 4 },
  markPaidTxt: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  paidBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, gap: 4 },
  paidTxt: { fontSize: 11, fontWeight: '700', color: '#065F46' },
  input: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 12, fontSize: 14, color: '#0F172A' },
  dateInput: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 12, gap: 12 },
  dateText: { fontSize: 14, color: '#0F172A', fontWeight: '600' },
  itemRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  removeBtn: { padding: 10, backgroundColor: '#FEF2F2', borderRadius: 10 },
  addItemBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 6 },
  addItemTxt: { color: '#2563EB', fontWeight: '600', fontSize: 14 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 16, borderTopWidth: 1, borderTopColor: '#F1F5F9', marginTop: 8 },
  totalLabel: { fontSize: 15, fontWeight: '700', color: '#475569' },
  totalAmt: { fontSize: 22, fontWeight: '800', color: '#0F172A' },
  generateBtn: { backgroundColor: '#2563EB', paddingVertical: 16, borderRadius: 14, alignItems: 'center', marginTop: 16 },
  generateBtnTxt: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: '#FFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '70%', paddingBottom: 20 },
  pickerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  pickerTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  pickerSearch: { flexDirection: 'row', alignItems: 'center', margin: 12, backgroundColor: '#F8FAFC', borderRadius: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 8 },
  pickerSearchInput: { flex: 1, padding: 10, fontSize: 14, color: '#0F172A' },
  pickerItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F8FAFC' },
  pickerItemTxt: { fontSize: 15, color: '#0F172A', fontWeight: '500' },
  screenshotOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  screenshotSheet: { backgroundColor: '#FFF', borderRadius: 16, width: '100%', height: '80%' },
  screenshotHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  screenshotTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  screenshotImage: { width: '100%', height: 300, borderRadius: 8, marginBottom: 12 },
  paidAmountBadge: { backgroundColor: '#DCFCE7', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, marginTop: 8 },
  paidAmountText: { fontSize: 14, fontWeight: '700', color: '#065F46' },
  screenshotFooter: { padding: 16, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  screenshotCloseBtn: { backgroundColor: '#F1F5F9', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  screenshotCloseBtnText: { fontSize: 14, fontWeight: '700', color: '#64748B' },
  editOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  editSheet: { backgroundColor: '#FFF', borderRadius: 20, width: '100%', maxWidth: 500, maxHeight: '85%', padding: 20 },
  editHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  editTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
});
