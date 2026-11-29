import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  StatusBar,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Modal,
  ActivityIndicator,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { MapPin, RefreshCw, Mail, Lock, Eye, EyeOff, Phone, User, CheckCircle, X } from 'lucide-react-native';
import * as Location from 'expo-location';
import { store } from '../../utils/store';
import { fetchUser, updateUser, saveUser, fetchPublicLoginLookup, findPublicLoginLookupByEmail, createPublicLoginLookup } from '../../database';
import { getAuthInstance } from '../../database/firebase';
import { TERMS_SECTIONS, PRIVACY_SECTIONS } from '../../utils/legal';

const BLUE = '#2563EB';
const BLUE_DARK = '#1D4ED8';
const BLUE_LIGHT = '#EFF6FF';

export default function LoginScreen() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  // Structured address fields (4 fields)
  const [houseNo, setHouseNo] = useState('');
  const [area, setArea] = useState('');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [existingCustomer, setExistingCustomer] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const [forgotPasswordModalVisible, setForgotPasswordModalVisible] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [isDetectingLocation, setIsDetectingLocation] = useState(false);
  const [locationDetected, setLocationDetected] = useState(false);
  const [locationCoords, setLocationCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [detectedLocation, setDetectedLocation] = useState<string | null>(null);

  const showToast = (msg: string, ok = true) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3000);
  };

  const handleDetectLocation = async () => {
    setIsDetectingLocation(true);
    
    try {
      // Request location permission
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'Location permission is required to detect your address. Please enable it in settings.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() }
          ]
        );
        setIsDetectingLocation(false);
        return;
      }

      // Check if location services are enabled
      const isLocationServicesEnabled = await Location.hasServicesEnabledAsync();
      if (!isLocationServicesEnabled) {
        Alert.alert(
          'Location Services Disabled',
          'Please enable location services in your device settings to use auto-detect. You can also enter your address manually below.',
          [
            { text: 'Enter Manually', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() }
          ]
        );
        setIsDetectingLocation(false);
        setLocationDetected(true); // Allow manual entry
        return;
      }

      // Try to get location with retries (up to 3 attempts)
      let location = null;
      let attempts = 0;
      const maxAttempts = 3;

      while (attempts < maxAttempts && !location) {
        attempts++;
        try {
          // Use high accuracy for faster results
          location = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });
          break; // Success, exit loop
        } catch (error) {
          console.log(`Location attempt ${attempts} failed:`, error);
          if (attempts < maxAttempts) {
            // Wait 1 second before retry
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        }
      }

      if (!location) {
        throw new Error('Failed to get location after multiple attempts');
      }

      const { latitude, longitude } = location.coords;
      setLocationCoords({ latitude, longitude });

      // Try reverse geocoding to get address components
      try {
        const response = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`,
          {
            headers: {
              'User-Agent': 'NewspaperDeliveryApp/1.0',
              'Accept-Language': 'en-IN,en'
            }
          }
        );
        
        if (response.ok) {
          const data = await response.json();
          if (data && data.address) {
            const addr = data.address;
            const fullAddress = data.display_name || '';
            
            // Extract and auto-fill address components
            const pincodeMatch = fullAddress.match(/\b\d{6}\b/);
            if (pincodeMatch) setPincode(pincodeMatch[0]);
            
            // Extract city/district/state
            let detectedCity = addr.city || addr.town || addr.village || addr.municipality || addr.state_district || addr.district || '';
            setCity(detectedCity);
            
            // Extract area
            let detectedArea = addr.suburb || addr.neighbourhood || addr.road || addr.village || '';
            setArea(detectedArea);
            
            // Extract house number
            setHouseNo(addr.house_number || '');
            
            // Set full address
            setAddress(fullAddress);

            // Keep only the detected address string, stored separately so it
            // survives even if the customer edits the typed address afterwards.
            setDetectedLocation(fullAddress);
            
            setLocationDetected(true);
            showToast('Location detected! You can edit the address if needed.');
            return;
          }
        }
      } catch (geocodingError) {
        console.error('Geocoding failed:', geocodingError);
      }

      // If geocoding fails, still mark as detected for manual entry
      setLocationDetected(true);
      showToast('Location detected! Please enter your address manually.');
    } catch (error) {
      console.error('Location error:', error);
      
      Alert.alert(
        'Location Detection Failed',
        'Could not detect your location. Please check your GPS signal or enter your address manually.',
        [
          { text: 'Enter Manually', style: 'cancel' },
          { text: 'Try Again', onPress: () => handleDetectLocation() }
        ]
      );
      
      // Still allow manual entry
      setLocationDetected(true);
      showToast('You can enter your address manually below.');
    } finally {
      setIsDetectingLocation(false);
    }
  };

  const handleResetPassword = async () => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    const trimmedEmail = resetEmail.trim();
    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      showToast('Please enter a valid email address', false);
      return;
    }

    setResetLoading(true);
    try {
      // Check the email was actually used at signup (lookup is world-readable)
      let lookupData = await findPublicLoginLookupByEmail(trimmedEmail);
      if (!lookupData && trimmedEmail !== trimmedEmail.toLowerCase()) {
        // Stored emails may be lowercase; retry to avoid a case-only mismatch
        lookupData = await findPublicLoginLookupByEmail(trimmedEmail.toLowerCase());
      }
      if (!lookupData) {
        showToast('No account found with this email', false);
        setResetLoading(false);
        return;
      }

      // Email matched — send the Firebase Auth password reset email
      try {
        await getAuthInstance()?.sendPasswordResetEmail(lookupData.email);
        showToast('Password reset email sent!');
        setForgotPasswordModalVisible(false);
        setResetEmail('');
      } catch (firebaseError: any) {
        console.error('Firebase Auth password reset error:', firebaseError.code, firebaseError.message);
        showToast('Failed to send password reset email', false);
      }
    } catch (error) {
      showToast('Failed to reset password', false);
    } finally {
      setResetLoading(false);
    }
  };

  const validateForm = () => {
    // Email validation - strict format with proper domain
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!isLogin && (!email || !emailRegex.test(email))) {
      showToast('Please enter a valid email address (e.g., name@gmail.com, name@yahoo.com)', false);
      return false;
    }

    // Additional check: ensure domain has proper TLD (at least 2 letters)
    if (!isLogin) {
      const domainParts = email.split('@');
      if (domainParts.length !== 2 || !domainParts[1]) {
        showToast('Please enter a valid email address with proper domain', false);
        return false;
      }
      const domain = domainParts[1];
      const tld = domain.split('.').pop();
      if (!tld || tld.length < 2 || !/^[a-zA-Z]{2,}$/.test(tld)) {
        showToast('Please enter a valid email address with proper domain extension (.com, .in, .org, etc.)', false);
        return false;
      }
    }
    
    // Phone validation - exactly 10 digits, India only
    // Intentionally does not reveal which leading digits are allowed, so the
    // message cannot be used as a hint to guess a number that passes validation.
    const phoneRegex = /^[6-9]\d{9}$/;
    if (!phone || !phoneRegex.test(phone)) {
      showToast('Please enter a valid number', false);
      return false;
    }
    
    // Password validation - minimum 6 characters
    if (!password || password.length < 6) {
      showToast('Password must be at least 6 characters', false);
      return false;
    }
    
    // Confirm password for signup
    if (!isLogin && password !== confirmPassword) {
      showToast('Passwords do not match', false);
      return false;
    }
    
    // Name validation - only letters and spaces, minimum 2 characters
    const nameRegex = /^[a-zA-Z\s]{2,}$/;
    if (!isLogin && (!name || !nameRegex.test(name.trim()))) {
      showToast('Please enter a valid name (letters only, minimum 2 characters)', false);
      return false;
    }
    
    // Address validation - structured fields like Swiggy/Zomato
    if (!isLogin) {
      // Location detection is mandatory
      if (!locationDetected || !locationCoords) {
        showToast('Please detect your location using the auto-detect button', false);
        return false;
      }
      // At minimum, require area (auto-detected or manual)
      if (!area || area.trim().length < 3) {
        showToast('Please enter your area/street (minimum 3 characters)', false);
        return false;
      }
      // City is optional if auto-detection fails
      // Pincode validation - exactly 6 digits if provided
      if (pincode && pincode.length !== 6) {
        showToast('Please enter a valid 6-digit pincode', false);
        return false;
      }
    }
    
    return true;
  };

  const handleAuth = async () => {
    if (!validateForm()) return;

    setLoading(true);
    try {
      if (isLogin) {
        // Step 1: Login with phone + password (current system)
        const authPhone = phone.trim();

        // Step 2: Get email from public lookup (minimal data, no sensitive info)
        const lookupData = await fetchPublicLoginLookup(authPhone);

        if (!lookupData) {
          showToast('No account found with this phone number', false);
          setLoading(false);
          return;
        }

        // Step 3: Authenticate with Firebase using email (for security token)
        if (lookupData.email) {
          try {
            console.log('Attempting Firebase Auth with email:', lookupData.email);
            const authResult = await getAuthInstance()?.signInWithEmailAndPassword(lookupData.email, password);
            console.log('Firebase Auth successful');

            // Step 4: Now read user document (authenticated, UID-based security)
            const userByPhone = await fetchUser(authPhone);

            if (!userByPhone) {
              showToast('Account data not found', false);
              setLoading(false);
              return;
            }

            // Store UID in user document for security (if not already set)
            if (authResult?.user?.uid && !userByPhone.uid) {
              await updateUser(authPhone, { uid: authResult.user.uid });
              userByPhone.uid = authResult.user.uid;
            }

            // Update last login timestamp for inactive user cleanup
            await updateUser(authPhone, { lastLoginAt: new Date().toISOString() });

            // Step 5: Set user in store
            store.setUser({
              name: userByPhone.name,
              phone: userByPhone.phone ?? '',
              email: userByPhone.email,
              address: userByPhone.address,
              isAdmin: userByPhone.isAdmin || false,
              customerKind: userByPhone.customerKind ?? 'new',
              approvalStatus: userByPhone.approvalStatus ?? 'approved',
            });
            showToast('Welcome back!');

            // Navigate to home after successful login
            const user = store.getUser();
            if (user?.isAdmin) {
              router.replace('/customer/bottom_nav/admin');
            } else {
              router.replace('/customer/bottom_nav/home');
            }
          } catch (firebaseError: any) {
            console.error('Firebase Auth error:', firebaseError.code, firebaseError.message);

            // If Firebase user doesn't exist, create it
            if (firebaseError.code === 'auth/user-not-found' || firebaseError.code === 'auth/invalid-credential') {
              try {
                console.log('Creating Firebase Auth user...');
                await getAuthInstance()?.createUserWithEmailAndPassword(lookupData.email, password);
                console.log('Firebase Auth user created successfully');

                // Retry login after creating user
                const authResult2 = await getAuthInstance()?.signInWithEmailAndPassword(lookupData.email, password);
                const userByPhone = await fetchUser(authPhone);

                if (!userByPhone) {
                  showToast('Account data not found', false);
                  setLoading(false);
                  return;
                }

                if (authResult2?.user?.uid && !userByPhone.uid) {
                  await updateUser(authPhone, { uid: authResult2.user.uid });
                  userByPhone.uid = authResult2.user.uid;
                }

                // Update last login timestamp for inactive user cleanup
                await updateUser(authPhone, { lastLoginAt: new Date().toISOString() });

                store.setUser({
                  name: userByPhone.name,
                  phone: userByPhone.phone ?? '',
                  email: userByPhone.email,
                  address: userByPhone.address,
                  isAdmin: userByPhone.isAdmin || false,
                  customerKind: userByPhone.customerKind ?? 'new',
                  approvalStatus: userByPhone.approvalStatus ?? 'approved',
                });
                showToast('Welcome back!');

                const user = store.getUser();
                if (user?.isAdmin) {
                  router.replace('/customer/bottom_nav/admin');
                } else {
                  router.replace('/customer/bottom_nav/home');
                }
              } catch (createError: any) {
                console.error('Firebase Auth create error:', createError.code, createError.message);
                if (createError.code === 'auth/email-already-in-use') {
                  showToast('Email already registered with different password. Please use password reset.', false);
                  setLoading(false);
                  return;
                }
                console.error('Firebase Auth failed, continuing without it');
              }
            } else if (firebaseError.code === 'auth/wrong-password') {
              showToast('Wrong password', false);
              setLoading(false);
              return;
            } else {
              console.error('Firebase Auth error, continuing without it:', firebaseError.code);
              showToast('Authentication failed', false);
              setLoading(false);
              return;
            }
          }
        } else {
          showToast('Email not found in account', false);
          setLoading(false);
          return;
        }
      } else {
        // Signup: check for an existing account using the PUBLIC lookup only.
        // The `users` collection cannot be read before Firebase Auth completes,
        // so reading it here would fail with firestore/permission-denied.
        const existingLookup = await fetchPublicLoginLookup(phone.trim());

        if (existingLookup) {
          showToast('An account with this phone number already exists. Please login.', false);
          setLoading(false);
          return;
        }

        // Combine structured address fields
        const fullAddress = [
          houseNo.trim(),
          area.trim(),
          city.trim(),
          pincode.trim(),
        ].filter(Boolean).join(', ');

        // Create Firebase Auth user with email + password
        let authUid: string | undefined;
        try {
          console.log('Creating Firebase Auth user for signup...');
          console.log('Email:', email.trim());
          console.log('Auth instance:', getAuthInstance());
          const authResult = await getAuthInstance()?.createUserWithEmailAndPassword(email.trim(), password);
          console.log('Firebase Auth user created successfully');
          authUid = authResult?.user?.uid;
        } catch (firebaseError: any) {
          console.error('Firebase Auth signup error:', firebaseError);
          console.error('Error code:', firebaseError.code);
          console.error('Error message:', firebaseError.message);
          console.error('Full error:', JSON.stringify(firebaseError));
          // ALWAYS show the full error for debugging
          const errorMsg = `Auth Error: ${firebaseError.code || 'Unknown'} - ${firebaseError.message || 'Unknown error'}`;
          showToast(errorMsg, false);
          setLoading(false);
          return;
        }

        // Create user in Firestore with phone as document ID
        const isAdminUser = phone.trim() === '9972505709' || phone.trim() === '8123363394';
        const newUser = {
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: fullAddress,
          isAdmin: isAdminUser, // Set admin flag for admin phone numbers
          customerKind: (existingCustomer ? 'legacy' : 'new') as 'new' | 'legacy',
          approvalStatus: (existingCustomer ? 'pending' : 'approved') as 'pending' | 'approved',
          createdAt: new Date().toISOString(),
          lastLoginAt: new Date().toISOString(), // Set initial login timestamp
          location: locationCoords, // Store GPS coordinates for verification
          detectedLocation: detectedLocation, // Address captured by auto-detect, kept separate from the typed address
          uid: authUid, // Firebase Auth UID for security
        };

        await saveUser(newUser);

        // Create public login lookup document (minimal data - only email)
        await createPublicLoginLookup(phone.trim(), email.trim(), authUid);

        // After signup, switch to login mode with phone number pre-filled
        showToast('Account created! Please login.');
        setPhone(phone.trim());
        setPassword('');
        setIsLogin(true);
      }
    } catch (error: any) {
      console.error('Auth error:', error);
      showToast(`Error: ${error.message || 'Unknown error'}`, false);
    } finally {
      setLoading(false);
    }
  };

  const canProceed = phone.length === 10 && password.length >= 6 &&
    (isLogin ? true : (
      // Strict email validation
      /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email) &&
      // Additional domain check
      email.split('@').length === 2 &&
      (email.split('@')[1]?.split('.').pop()?.length || 0) >= 2 &&
      // Other validations
      password === confirmPassword &&
      name.trim().length > 0 &&
      area.trim().length > 0 &&
      locationDetected
    ));

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="light-content" backgroundColor={BLUE} />

      {/* Toast */}
      {toast && (
        <View style={[s.toast, { backgroundColor: toast.ok ? '#16A34A' : '#DC2626' }]}>
          <Text style={s.toastText}>{toast.msg}</Text>
        </View>
      )}

      {/* Header */}
      <View style={s.header}>
        <Text style={s.headerIcon}>📰</Text>
        <Text style={s.headerTitle}>Newspaper<Text style={s.headerAccent}>Delivery</Text></Text>
        <Text style={s.headerSubtitle}>Your daily newspaper, at your doorstep</Text>
      </View>

      {/* Form */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.formContainer}>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={s.form}>
            {/* Login/Signup Toggle */}
            <View style={s.toggleContainer}>
              <TouchableOpacity
                style={[s.toggleButton, isLogin && s.toggleButtonActive]}
                onPress={() => setIsLogin(true)}
                activeOpacity={0.8}
              >
                <Text style={[s.toggleText, isLogin && s.toggleTextActive]}>Sign In</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.toggleButton, !isLogin && s.toggleButtonActive]}
                onPress={() => setIsLogin(false)}
                activeOpacity={0.8}
              >
                <Text style={[s.toggleText, !isLogin && s.toggleTextActive]}>Sign Up</Text>
              </TouchableOpacity>
            </View>

            {/* Email (Signup only - required for Firebase Auth) */}
            {!isLogin && (
              <>
                <Text style={s.label}>Email Address</Text>
                <View style={s.inputContainer}>
                  <Mail size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="your@email.com"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    value={email}
                    onChangeText={setEmail}
                  />
                </View>
              </>
            )}

            {/* Phone Number (Always required for database key and login) */}
            <Text style={s.label}>Phone Number</Text>
            <View style={s.inputContainer}>
              <Phone size={18} color="#9CA3AF" style={s.inputIcon} />
              <Text style={s.countryCode}>+91</Text>
              <TextInput
                style={[s.input, s.phoneInput]}
                placeholder="10-digit number"
                placeholderTextColor="#9CA3AF"
                keyboardType="number-pad"
                maxLength={10}
                value={phone}
                onChangeText={(text) => {
                  // Only allow numbers
                  const numericText = text.replace(/[^0-9]/g, '');
                  setPhone(numericText);
                }}
              />
            </View>

            {/* Password */}
            <Text style={s.label}>Password</Text>
            <View style={s.inputContainer}>
              <Lock size={18} color="#9CA3AF" style={s.inputIcon} />
              <TextInput
                style={s.input}
                placeholder={isLogin ? "Enter your password" : "Create a password"}
                placeholderTextColor="#9CA3AF"
                secureTextEntry={!showPassword}
                value={password}
                onChangeText={setPassword}
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={s.eyeIcon}>
                {showPassword ? <EyeOff size={18} color="#9CA3AF" /> : <Eye size={18} color="#9CA3AF" />}
              </TouchableOpacity>
            </View>

            {/* Forgot Password (Login only) */}
            {isLogin && (
              <TouchableOpacity onPress={() => setForgotPasswordModalVisible(true)} style={s.forgotPasswordBtn}>
                <Text style={s.forgotPasswordText}>Forgot Password?</Text>
              </TouchableOpacity>
            )}

            {/* Confirm Password (Signup only) */}
            {!isLogin && (
              <>
                <Text style={s.label}>Confirm Password</Text>
                <View style={s.inputContainer}>
                  <Lock size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="Confirm your password"
                    placeholderTextColor="#9CA3AF"
                    secureTextEntry={!showConfirmPassword}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                  />
                  <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)} style={s.eyeIcon}>
                    {showConfirmPassword ? <EyeOff size={18} color="#9CA3AF" /> : <Eye size={18} color="#9CA3AF" />}
                  </TouchableOpacity>
                </View>
                {confirmPassword && password !== confirmPassword && (
                  <Text style={s.passwordError}>Passwords do not match</Text>
                )}
              </>
            )}

            {/* Name (Signup only) */}
            {!isLogin && (
              <>
                <Text style={s.label}>Your Name</Text>
                <View style={s.inputContainer}>
                  <User size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="Enter your full name"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="words"
                    value={name}
                    onChangeText={(text) => {
                      // Only allow letters and spaces
                      const letterText = text.replace(/[^a-zA-Z\s]/g, '');
                      setName(letterText);
                    }}
                  />
                </View>
              </>
            )}

            {/* Address (Signup only) - Structured like Swiggy/Zomato */}
            {!isLogin && (
              <>
                <Text style={s.label}>Delivery Address</Text>

                {/* Auto Detect Location Button */}
                <TouchableOpacity
                  style={[s.autoDetectBtn, locationDetected && s.autoDetectBtnDetected]}
                  onPress={handleDetectLocation}
                  disabled={isDetectingLocation}
                  activeOpacity={0.8}
                >
                  {isDetectingLocation ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : locationDetected ? (
                    <>
                      <CheckCircle size={16} color="#FFFFFF" />
                      <Text style={s.autoDetectBtnText}>Location Detected</Text>
                    </>
                  ) : (
                    <>
                      <MapPin size={16} color="#FFFFFF" />
                      <Text style={s.autoDetectBtnText}>Auto Detect Location</Text>
                    </>
                  )}
                </TouchableOpacity>

                {/* Detected Location (Read-only) */}
                {locationDetected && (
                  <View style={s.detectedLocationBox}>
                    <MapPin size={16} color="#2563EB" />
                    <View style={{ flex: 1, marginLeft: 8 }}>
                      <Text style={s.detectedLocationTitle}>Detected Location</Text>
                      <Text style={s.detectedLocationText} numberOfLines={2}>
                        {address || 'Location detected'}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Manual Entry Fields */}
                <Text style={[s.label, { marginTop: 16 }]}>Enter Your Address Details</Text>

                {/* House/Flat No */}
                <View style={s.inputContainer}>
                  <MapPin size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="House/Flat No."
                    placeholderTextColor="#9CA3AF"
                    value={houseNo}
                    onChangeText={setHouseNo}
                  />
                </View>

                {/* Area/Street */}
                <View style={s.inputContainer}>
                  <MapPin size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="Area/Street"
                    placeholderTextColor="#9CA3AF"
                    value={area}
                    onChangeText={setArea}
                  />
                </View>

                {/* City */}
                <View style={s.inputContainer}>
                  <MapPin size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="City"
                    placeholderTextColor="#9CA3AF"
                    value={city}
                    onChangeText={setCity}
                  />
                </View>

                {/* Pincode */}
                <View style={s.inputContainer}>
                  <MapPin size={18} color="#9CA3AF" style={s.inputIcon} />
                  <TextInput
                    style={s.input}
                    placeholder="Pincode (6 digits)"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={pincode}
                    onChangeText={setPincode}
                  />
                </View>
              </>
            )}

            {/* Existing Customer Toggle (Signup only) */}
            {!isLogin && (
              <TouchableOpacity
                style={s.existingCustomerContainer}
                onPress={() => setExistingCustomer(!existingCustomer)}
                activeOpacity={0.7}
              >
                <View style={[s.checkbox, existingCustomer && s.checkboxChecked]}>
                  {existingCustomer && <CheckCircle size={14} color="#FFFFFF" />}
                </View>
                <View style={s.existingCustomerText}>
                  <Text style={s.existingCustomerTitle}>Existing customer</Text>
                  <Text style={s.existingCustomerSubtitle}>Tick if you are a previous active customer</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Submit Button */}
            <TouchableOpacity
              style={[s.submitButton, !canProceed && s.submitButtonDisabled]}
              disabled={!canProceed || loading}
              onPress={handleAuth}
              activeOpacity={0.9}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={s.submitButtonText}>{isLogin ? 'Sign In' : 'Create Account'}</Text>
              )}
            </TouchableOpacity>

            {/* Terms & Privacy Links */}
            <View style={s.termsContainer}>
              <TouchableOpacity style={s.termsLink} onPress={() => setLegalDoc('terms')}>
                <Text style={s.termsLinkText}>Terms of Service</Text>
              </TouchableOpacity>
              <Text style={s.termsSeparator}>•</Text>
              <TouchableOpacity style={s.termsLink} onPress={() => setLegalDoc('privacy')}>
                <Text style={s.termsLinkText}>Privacy Policy</Text>
              </TouchableOpacity>
              <Text style={s.termsSeparator}>•</Text>
              <TouchableOpacity style={s.termsLink} onPress={() => router.push('/vendor/login')}>
                <Text style={s.termsLinkText}>Are you a vendor?</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Forgot Password Modal */}
      <Modal
        visible={forgotPasswordModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setForgotPasswordModalVisible(false)}
      >
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>Reset Password</Text>
            <Text style={s.modalSubtitle}>Enter the email you used while signing up</Text>
            
            <Text style={s.label}>Email</Text>
            <View style={s.inputContainer}>
              <Mail size={18} color="#9CA3AF" style={s.inputIcon} />
              <TextInput
                style={s.input}
                placeholder="you@example.com"
                placeholderTextColor="#9CA3AF"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={resetEmail}
                onChangeText={setResetEmail}
              />
            </View>

            <View style={s.modalButtons}>
              <TouchableOpacity
                style={s.modalCancelBtn}
                onPress={() => {
                  setForgotPasswordModalVisible(false);
                  setResetEmail('');
                }}
              >
                <Text style={s.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={s.modalConfirmBtn}
                onPress={handleResetPassword}
                disabled={resetLoading}
              >
                {resetLoading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={s.modalConfirmText}>Reset</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── TERMS & PRIVACY MODAL ── */}
      <Modal
        visible={legalDoc !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setLegalDoc(null)}
      >
        <View style={s.modalOverlay}>
          <View style={s.legalCard}>
            <View style={s.legalHeader}>
              <Text style={s.legalTitle}>{legalDoc === 'terms' ? 'Terms of Service' : 'Privacy Policy'}</Text>
              <TouchableOpacity onPress={() => setLegalDoc(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={20} color="#64748B" />
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
              {(legalDoc === 'terms' ? TERMS_SECTIONS : PRIVACY_SECTIONS).map((sec, i) => (
                <View key={i} style={{ marginBottom: 14 }}>
                  <Text style={s.legalHeading}>{i + 1}. {sec.title}</Text>
                  <Text style={s.legalBody}>{sec.body}</Text>
                </View>
              ))}
            </ScrollView>
            <TouchableOpacity style={s.legalCloseBtn} onPress={() => setLegalDoc(null)} activeOpacity={0.85}>
              <Text style={s.legalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  toast: {
    position: 'absolute',
    top: 52,
    left: 20,
    right: 20,
    zIndex: 99,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    elevation: 8,
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  header: {
    alignItems: 'center',
    paddingTop: 28,
    paddingBottom: 20,
    paddingHorizontal: 24,
    backgroundColor: BLUE,
  },
  headerIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  headerAccent: {
    color: '#BFDBFE',
  },
  headerSubtitle: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.85)',
    marginTop: 2,
    fontWeight: '500',
  },
  formContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -12,
  },
  form: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 20,
  },
  toggleContainer: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    marginBottom: 16,
  },
  toggleButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 7,
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  toggleButtonActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  toggleText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
  },
  toggleTextActive: {
    color: BLUE,
    fontWeight: '700',
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 2,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    marginBottom: 10,
    height: 44,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: '#1E293B',
    fontWeight: '600',
  },
  phoneInput: {
    marginLeft: 6,
  },
  countryCode: {
    fontSize: 15,
    fontWeight: '600',
    color: '#64748B',
    marginRight: 6,
  },
  eyeIcon: {
    padding: 6,
  },
  forgotPasswordBtn: {
    alignSelf: 'flex-end',
    marginTop: 8,
    marginBottom: 16,
  },
  forgotPasswordText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  passwordError: {
    fontSize: 12,
    color: '#EF4444',
    marginTop: 4,
    marginBottom: 10,
    fontWeight: '600',
  },
  autoDetectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 12,
    gap: 8,
  },
  detectedLocationBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  detectedLocationTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563EB',
    marginBottom: 4,
  },
  detectedLocationText: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
  },
  autoDetectBtnDetected: {
    backgroundColor: '#16A34A',
  },
  autoDetectBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
  },
  modalConfirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#2563EB',
    alignItems: 'center',
  },
  modalConfirmText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  gpsButton: {
    backgroundColor: BLUE_LIGHT,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginLeft: 6,
  },
  gpsButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: BLUE,
  },
  existingCustomerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 2,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  checkboxChecked: {
    backgroundColor: BLUE,
    borderColor: BLUE,
  },
  existingCustomerText: {
    flex: 1,
  },
  existingCustomerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 2,
  },
  existingCustomerSubtitle: {
    fontSize: 11,
    color: '#64748B',
  },
  submitButton: {
    backgroundColor: BLUE,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
    shadowColor: BLUE,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  submitButtonDisabled: {
    backgroundColor: '#CBD5E1',
    shadowOpacity: 0,
    elevation: 0,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  termsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  termsLink: {
    paddingHorizontal: 4,
  },
  termsLinkText: {
    fontSize: 12,
    fontWeight: '600',
    color: BLUE,
    textDecorationLine: 'underline',
  },
  termsSeparator: {
    fontSize: 12,
    color: '#94A3B8',
    marginHorizontal: 4,
  },
  legalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 420,
    height: '80%',
  },
  legalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  legalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#1E293B',
  },
  legalHeading: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  legalBody: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
  },
  legalCloseBtn: {
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#2563EB',
    alignItems: 'center',
  },
  legalCloseText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    width: '100%',
    maxWidth: 300,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1E293B',
    marginTop: 14,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 18,
  },
  errorIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FEE2E2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  retryButton: {
    backgroundColor: '#EF4444',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    marginBottom: 6,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  cancelButton: {
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  cancelButtonText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
});