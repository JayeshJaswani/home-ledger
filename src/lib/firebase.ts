import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, Firestore, getDocFromServer, getFirestore } from 'firebase/firestore';
import {
  firebaseConfigStatus,
  resolvedFirebaseConfig,
} from './firebaseConfig';

export { firebaseConfigStatus, resolvedFirebaseConfig };

let app!: FirebaseApp;
let db!: Firestore;
let auth!: Auth;
let firebaseInitError: string | null = firebaseConfigStatus.errorMessage;

if (firebaseConfigStatus.isValid) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
    db = getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId);
    auth = getAuth(app);
  } catch (err) {
    firebaseInitError =
      err instanceof Error
        ? err.message
        : 'Failed to initialize Firebase client SDK.';
    console.error('[firebase] Client initialization failed:', err);
  }
} else {
  console.error('[firebase]', firebaseConfigStatus.errorMessage);
}

export { app, auth, db, firebaseInitError };

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error(
        `Please check your Firebase configuration for project "${resolvedFirebaseConfig.projectId}": the client is offline.`
      );
    }
  }
}

void testConnection();
