import rawAppletConfig from '../../firebase-applet-config.json';

export interface ClientFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  firestoreDatabaseId: string;
}

export interface FirebaseConfigStatus {
  isValid: boolean;
  missingFields: string[];
  errorMessage: string | null;
  warningMessage: string | null;
  projectId: string;
  authDomain: string;
  storageBucket: string;
  firestoreDatabaseId: string;
  source: 'env' | 'config-file' | 'mixed';
}

const PLACEHOLDER_VALUES = new Set([
  'remixed-project-id',
  'remixed-app-id',
  'remixed-api-key',
  'remixed-auth-domain',
  'remixed-storage-bucket',
  'remixed-database-id',
  'my_firebase_api_key',
  'my_firebase_project_id',
  'my_firebase_app_id',
]);

function cleanValue(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return '';
  if (/^remixed-/i.test(trimmed) || /^MY_[A-Z0-9_]+$/.test(trimmed)) return '';
  return trimmed;
}

export function normalizeStorageBucketName(raw: string): string {
  return raw
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/, '');
}

function resolveClientFirebaseSetup(): {
  config: ClientFirebaseConfig;
  status: FirebaseConfigStatus;
} {
  const fileCfg = rawAppletConfig as Partial<ClientFirebaseConfig>;

  const envApiKey = cleanValue(import.meta.env.VITE_FIREBASE_API_KEY);
  const envProjectId = cleanValue(import.meta.env.VITE_FIREBASE_PROJECT_ID);
  const envAuthDomain = cleanValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
  const envStorageBucket = normalizeStorageBucketName(
    cleanValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET)
  );
  const envAppId = cleanValue(import.meta.env.VITE_FIREBASE_APP_ID);
  const envMessagingSenderId = cleanValue(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID
  );
  const envMeasurementId = cleanValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID);
  const envDatabaseId = cleanValue(
    import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID
  );

  const fileApiKey = cleanValue(fileCfg.apiKey);
  const fileProjectId = cleanValue(fileCfg.projectId);
  const fileAuthDomain = cleanValue(fileCfg.authDomain);
  const fileStorageBucket = normalizeStorageBucketName(
    cleanValue(fileCfg.storageBucket)
  );
  const fileAppId = cleanValue(fileCfg.appId);
  const fileMessagingSenderId = cleanValue(fileCfg.messagingSenderId);
  const fileMeasurementId = cleanValue(fileCfg.measurementId);
  const fileDatabaseId = cleanValue(fileCfg.firestoreDatabaseId);

  const projectId = envProjectId || fileProjectId;
  const projectChangedByEnv = Boolean(
    envProjectId && fileProjectId && envProjectId !== fileProjectId
  );

  const authDomain =
    envAuthDomain ||
    (!projectChangedByEnv ? fileAuthDomain : '') ||
    (projectId ? `${projectId}.firebaseapp.com` : '');

  const storageBucket =
    envStorageBucket ||
    (!projectChangedByEnv ? fileStorageBucket : '') ||
    (projectId ? `${projectId}.firebasestorage.app` : '');

  const apiKey = envApiKey || fileApiKey;
  const appId = envAppId || fileAppId;
  const messagingSenderId = envMessagingSenderId || fileMessagingSenderId;
  const measurementId = envMeasurementId || fileMeasurementId;
  const firestoreDatabaseId = envDatabaseId || fileDatabaseId || '(default)';

  const hasAnyEnvOverride = Boolean(
    envApiKey ||
      envProjectId ||
      envAuthDomain ||
      envStorageBucket ||
      envAppId ||
      envMessagingSenderId ||
      envDatabaseId
  );
  const allCoreFromEnv = Boolean(envApiKey && envProjectId && envAppId);
  const source: FirebaseConfigStatus['source'] = allCoreFromEnv
    ? 'env'
    : hasAnyEnvOverride
      ? 'mixed'
      : 'config-file';

  const missingFields: string[] = [];
  if (!apiKey) missingFields.push('apiKey');
  if (!projectId) missingFields.push('projectId');
  if (!authDomain) missingFields.push('authDomain');
  if (!appId) missingFields.push('appId');

  let warningMessage: string | null = null;
  if (projectChangedByEnv && (!envApiKey || !envAppId)) {
    warningMessage = `VITE_FIREBASE_PROJECT_ID is set to "${projectId}", while apiKey/appId are still using firebase-applet-config.json (${fileProjectId}). Make sure all VITE_FIREBASE_* values match the same Firebase project.`;
  }

  const errorMessage =
    missingFields.length > 0
      ? `Firebase configuration is incomplete (missing: ${missingFields.join(
          ', '
        )}). Check firebase-applet-config.json or VITE_FIREBASE_* environment variables.`
      : null;

  return {
    config: {
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
      ...(measurementId ? { measurementId } : {}),
      firestoreDatabaseId,
    },
    status: {
      isValid: missingFields.length === 0,
      missingFields,
      errorMessage,
      warningMessage,
      projectId,
      authDomain,
      storageBucket,
      firestoreDatabaseId,
      source,
    },
  };
}

const resolved = resolveClientFirebaseSetup();

export const resolvedFirebaseConfig: ClientFirebaseConfig = resolved.config;
export const firebaseConfigStatus: FirebaseConfigStatus = resolved.status;
