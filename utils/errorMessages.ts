/**
 * Turns raw SDK / backend errors into short, plain-language messages that are
 * safe to show to users.
 *
 * Rules:
 *  - Never surface internal wording (no "Firebase", no error codes, no stack text).
 *  - Detect connection problems and ask the user to turn on the internet.
 *  - Fall back to a generic message when the error cannot be named.
 */

interface RawError {
  code?: string;
  message?: string;
}

export const OFFLINE_MESSAGE =
  'No internet connection. Please turn on your internet and try again.';

// Shown when the backend is up but temporarily cannot serve the request.
// Kept deliberately generic so nothing about limits or plans is revealed.
export const BUSY_MESSAGE =
  'Our service is temporarily busy. Please try again in a little while.';

// Error codes that always mean "the request never reached the server".
const NETWORK_CODES = new Set<string>([
  'auth/network-request-failed',
  'unavailable',
  'deadline-exceeded',
  'firestore/unavailable',
  'storage/retry-limit-exceeded',
]);

// Error codes that mean the backend is reachable but temporarily refusing to
// serve the request (e.g. it is momentarily over capacity).
const BUSY_CODES = new Set<string>([
  'resource-exhausted',
  'firestore/resource-exhausted',
  'quota-exceeded',
  'auth/quota-exceeded',
]);

// Phrases seen in low-level fetch / native network failures.
const NETWORK_PHRASES = [
  'network request failed',
  'network error',
  'failed to fetch',
  'timeout',
  'timed out',
  'offline',
  'no internet',
];

// Short, user-friendly wording for the errors we can name precisely.
const KNOWN_MESSAGES: Record<string, string> = {
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/missing-email': 'Please enter your email address.',
  'auth/missing-password': 'Please enter your password.',
  'auth/user-not-found': 'No account found with these details. Please check and try again.',
  'auth/wrong-password': 'Incorrect password. Please try again.',
  'auth/invalid-credential': 'Incorrect phone number or password. Please try again.',
  'auth/invalid-login-credentials': 'Incorrect phone number or password. Please try again.',
  'auth/email-already-in-use': 'This email is already registered. Please login instead.',
  'auth/weak-password': 'Password must be at least 6 characters.',
  'auth/user-disabled': 'This account has been disabled. Please contact support.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/requires-recent-login': 'For your security, please login again and retry.',
  'auth/operation-not-allowed': 'This sign-in method is not available right now.',
  'permission-denied': 'You do not have permission to do that.',
  'firestore/permission-denied': 'You do not have permission to do that.',
};

/** True when the error was caused by a missing / unstable internet connection. */
export function isNetworkError(error: unknown): boolean {
  const code = String((error as RawError)?.code ?? '').toLowerCase();
  const message = String((error as RawError)?.message ?? '').toLowerCase();
  if (code && NETWORK_CODES.has(code)) return true;
  return NETWORK_PHRASES.some((p) => message.includes(p));
}

/**
 * Returns a plain message for the given error. Always returns user-friendly
 * text — never the raw `.message` from the SDK.
 */
export function getErrorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  if (isNetworkError(error)) return OFFLINE_MESSAGE;
  const code = String((error as RawError)?.code ?? '').toLowerCase();
  if (code && BUSY_CODES.has(code)) return BUSY_MESSAGE;
  if (code && KNOWN_MESSAGES[code]) return KNOWN_MESSAGES[code];
  return fallback;
}
