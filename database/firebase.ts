// @ts-ignore - Native Firebase modules have different TypeScript exports
import auth from '@react-native-firebase/auth';
// @ts-ignore - Native Firebase modules have different TypeScript exports
import firestore from '@react-native-firebase/firestore';
// @ts-ignore - Native Firebase modules have different TypeScript exports
import storage from '@react-native-firebase/storage';

// Native Firebase SDK v20.5.0 - default exports are initialized instances
const authInstance = auth();
const dbInstance = firestore();
const storageInstance = storage();

console.log('[Firebase] Firebase modules initialized');

// Native Firebase SDK - shares authentication state with @react-native-firebase/auth
export const db = dbInstance;
export const storageRef = storageInstance;
export const FieldValue = firestore.FieldValue;

// Firebase Auth instance for use in login/signup
export function getAuthInstance() {
  return authInstance;
}

// ── Auth account helpers (used when a customer deletes their account) ────────

// The currently signed-in Firebase Auth user (null if not signed in).
export function getCurrentAuthUser() {
  return authInstance.currentUser;
}

// Re-authenticate the signed-in user with their password. Firebase only allows
// deleting an account after a recent login, so we confirm the password first.
export async function reauthenticateCurrentUser(password: string): Promise<{ ok: boolean; code?: string }> {
  const user = authInstance.currentUser;
  if (!user || !user.email) return { ok: false, code: 'no-user' };
  try {
    // @ts-ignore - EmailAuthProvider is a static on the native auth module
    const credential = auth.EmailAuthProvider.credential(user.email, password);
    await user.reauthenticateWithCredential(credential);
    return { ok: true };
  } catch (error: any) {
    return { ok: false, code: error?.code };
  }
}

// Permanently delete the signed-in user's Firebase Auth account (removes the
// email so the same email can be used to sign up again later).
export async function deleteCurrentAuthAccount(): Promise<{ ok: boolean; code?: string }> {
  const user = authInstance.currentUser;
  if (!user) return { ok: true };
  try {
    await user.delete();
    return { ok: true };
  } catch (error: any) {
    return { ok: false, code: error?.code };
  }
}

export default { db, storage: storageRef, auth: authInstance, FieldValue };
