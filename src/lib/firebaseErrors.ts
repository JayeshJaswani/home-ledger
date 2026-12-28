import { firebaseConfigStatus } from './firebaseConfig';

function extractCodeFromUnknown(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = extractCodeFromUnknown(err);
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const projectLabel = firebaseConfigStatus.projectId || 'your Firebase project';
  const authDomainLabel = firebaseConfigStatus.authDomain || 'your authDomain';

  switch (code) {
    case 'auth/unauthorized-domain': {
      const host =
        typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Google Sign-In is blocked on "${host}" because it is not listed under Authorized Domains for Firebase project "${projectLabel}". Add "${host}" in Firebase Console > Authentication > Settings > Authorized domains.`;
    }
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
      return `Firebase API key is invalid for project "${projectLabel}". Check firebase-applet-config.json or VITE_FIREBASE_API_KEY.`;
    case 'auth/configuration-not-found':
      return `Firebase Authentication is not configured for project "${projectLabel}" (${authDomainLabel}). Verify Google Sign-In is enabled in Firebase Console.`;
    case 'auth/operation-not-allowed':
      return `Google Sign-In is currently disabled for Firebase project "${projectLabel}". Enable Google as a sign-in provider in Firebase Authentication.`;
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google Sign-In window. Allow popups for this site and tap Sign in with Google again.';
    case 'auth/popup-closed-by-user':
      return 'The Google Sign-In window was closed before finishing. Tap Sign in with Google whenever you are ready.';
    case 'auth/cancelled-popup-request':
      return 'A previous sign-in window was superseded. Please tap Sign in with Google once more.';
    case 'auth/network-request-failed':
      return 'Could not reach Google Sign-In. Check your internet connection and try again.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled in Firebase Authentication.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts in a short time. Wait a moment and try again.';
    default:
      break;
  }

  if (/api-key-not-valid|invalid-api-key/i.test(rawMessage)) {
    return `Firebase API key is invalid for project "${projectLabel}". Check your Firebase config.`;
  }
  if (/unauthorized-domain/i.test(rawMessage)) {
    return `This domain is not authorized for Google Sign-In in Firebase project "${projectLabel}".`;
  }
  if (rawMessage.trim()) {
    return code ? `${rawMessage} (${code})` : rawMessage;
  }
  return 'Google Sign-In did not complete. Please try again.';
}

interface ParsedFirestoreErrorPayload {
  error?: string;
  operationType?: string;
  path?: string | null;
}

export function formatFirestoreSyncError(err: unknown): string {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const code = extractCodeFromUnknown(err);
  const projectLabel = firebaseConfigStatus.projectId || 'your Firebase project';
  const dbLabel = firebaseConfigStatus.firestoreDatabaseId || '(default)';

  let innerMessage = rawMessage;
  let pathLabel: string | null = null;

  if (rawMessage.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as ParsedFirestoreErrorPayload;
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        innerMessage = parsed.error.trim();
      }
      if (typeof parsed.path === 'string' && parsed.path.trim()) {
        pathLabel = parsed.path.trim();
      }
    } catch {
      // Keep rawMessage
    }
  }

  const combined = `${code ?? ''} ${innerMessage}`.toLowerCase();

  if (
    combined.includes('missing or insufficient permissions') ||
    combined.includes('permission-denied') ||
    combined.includes('permission_denied')
  ) {
    return `Cloud database permission was denied${
      pathLabel ? ` (${pathLabel})` : ''
    } for project "${projectLabel}". Confirm your Google email is verified and Firestore rules are deployed to database "${dbLabel}".`;
  }

  if (
    combined.includes('client is offline') ||
    combined.includes('unavailable') ||
    combined.includes('failed to get document')
  ) {
    return `Could not reach Firestore database "${dbLabel}" in project "${projectLabel}". Check your internet connection and Firebase project configuration.`;
  }

  if (combined.includes('not-found') || combined.includes('database') && combined.includes('not found')) {
    return `Firestore database "${dbLabel}" was not found in project "${projectLabel}". Verify firestoreDatabaseId in your Firebase config.`;
  }

  if (combined.includes('quota exceeded') || combined.includes('resource-exhausted')) {
    return 'Daily Firestore free-tier quota was exceeded. Quota resets at midnight Pacific time.';
  }

  if (combined.includes('unauthenticated')) {
    return 'Your Google sign-in session expired. Please sign out and sign in again to sync your ledger.';
  }

  return innerMessage || 'Cloud database sync encountered an unexpected error. Please try again.';
}
