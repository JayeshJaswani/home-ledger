import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { AlertTriangle, BookOpen, Camera, LogOut, Menu, Plus, TrendingUp, X } from 'lucide-react';
import {
  auth,
  db,
  firebaseConfigStatus,
  firebaseInitError,
  googleProvider,
  resolvedFirebaseConfig,
} from './lib/firebase';
import {
  formatFirebaseAuthError,
  formatFirestoreSyncError,
} from './lib/firebaseErrors';
import {
  clearAllLedgerData,
  createMonthlyBudgetPeriod,
  deleteReceiptWithItems,
  ensureAccountLedger,
  saveReceiptWithItems,
  subscribeToAccountLedger,
  updateBudgetPeriodRecord,
} from './lib/householdRepository';
import {
  buildDraftFromParsedReceipt,
  classifyScanError,
  parseReceiptImageFile,
  ReceiptScanError,
  ScanDraftMissingFlags,
} from './lib/receiptScanner';
import {
  attachReceiptPhotoWithFallback,
  clearStorageBucketUnavailable,
  markStorageBucketUnavailable,
} from './lib/receiptStorage';
import {
  BudgetPeriod,
  ItemAlias,
  LineItem,
  PrimaryTab,
  Receipt,
} from './types/ledger';
import {
  formatAED,
  getAvailableMonthlyKeys,
  getPeriodKeyFromDate,
  getPeriodLabel,
  syncBudgetRolloverChain,
} from './utils/ledgerCalculations';
import {
  BatchQueueItem,
  isBatchItemActiveStatus,
  useReceiptBatchQueue,
} from './hooks/useReceiptBatchQueue';
import { ScanBillTab } from './components/ScanBillTab';
import { LedgerTab } from './components/LedgerTab';
import { BudgetsGrowthTab } from './components/BudgetsGrowthTab';
import {
  BillEditorBatchContext,
  BillEditorScreen,
} from './components/BillEditorScreen';
import { CreateNewMonthModal } from './components/CreateNewMonthModal';

const TABS: { id: PrimaryTab; label: string; icon: typeof Camera }[] = [
  { id: 'scan', label: 'Scan Bill', icon: Camera },
  { id: 'ledger', label: 'Ledger', icon: BookOpen },
  { id: 'budgets', label: 'Budgets & Growth', icon: TrendingUp },
];

type EditorState =
  | { open: false }
  | {
      open: true;
      mode: 'create';
      draftSource: 'manual' | 'ai-scan';
      draftKey: number;
      batchItemId?: string;
      receipt: Receipt;
      items?: LineItem[];
      learnedAliasByItemId?: Record<string, string>;
      scanMissingFlags?: ScanDraftMissingFlags;
      strongerModelUsed?: boolean;
      draftFile?: File;
      localPreviewUrl?: string;
      pendingImageUrl?: string;
      pendingImagePath?: string;
      uploadingPhoto?: boolean;
      storageFallbackNotice?: string | null;
      returnTab: PrimaryTab;
    }
  | {
      open: true;
      mode: 'edit';
      draftKey: number;
      receipt: Receipt;
      items: LineItem[];
      draftFile?: File;
      localPreviewUrl?: string;
      pendingImageUrl?: string;
      pendingImagePath?: string;
      uploadingPhoto?: boolean;
      storageFallbackNotice?: string | null;
      returnTab: PrimaryTab;
    };

function buildDefaultPurchaseDateForMonth(monthKey?: string): string {
  const today = new Date().toISOString().slice(0, 10);
  if (monthKey && /^\d{4}-\d{2}$/.test(monthKey)) {
    if (today.slice(0, 7) === monthKey) {
      return `${today}T12:00:00`;
    }
    return `${monthKey}-01T12:00:00`;
  }
  return `${today}T12:00:00`;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [ledgerReady, setLedgerReady] = useState(false);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [budgetPeriods, setBudgetPeriods] = useState<BudgetPeriod[]>([]);
  const [itemAliases, setItemAliases] = useState<ItemAlias[]>([]);

  const [activeTab, setActiveTab] = useState<PrimaryTab>('ledger');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [createMonthOpen, setCreateMonthOpen] = useState(false);
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [editorBusy, setEditorBusy] = useState(false);
  const [retryingStrongerModel, setRetryingStrongerModel] = useState(false);
  const [retryScanError, setRetryScanError] = useState<string | null>(null);

  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [ledgerBanner, setLedgerBanner] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [serverHealthDiagnostic, setServerHealthDiagnostic] = useState<string | null>(
    firebaseConfigStatus.warningMessage
  );

  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const mobileDrawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileMenuOpenRef = useRef(false);
  const batchQueue = useReceiptBatchQueue();
  const autoOpenedSingleIdRef = useRef<string | null>(null);
  const activeDraftPreviewRef = useRef<string | null>(null);
  const activeUploadTokenRef = useRef(0);
  const activeUploadPromiseRef = useRef<Promise<void> | null>(null);
  const latestUploadedPhotoRef = useRef<{
    token: number;
    imageUrl?: string;
    imagePath?: string;
  } | null>(null);

  const revokeCurrentBlobPreview = () => {
    if (activeDraftPreviewRef.current) {
      URL.revokeObjectURL(activeDraftPreviewRef.current);
      activeDraftPreviewRef.current = null;
    }
  };

  const cleanupDraftPreviewUrl = () => {
    activeUploadTokenRef.current += 1;
    activeUploadPromiseRef.current = null;
    latestUploadedPhotoRef.current = null;
    revokeCurrentBlobPreview();
  };

  useEffect(() => {
    return () => {
      cleanupDraftPreviewUrl();
    };
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) {
      if (wasMobileMenuOpenRef.current) {
        wasMobileMenuOpenRef.current = false;
        mobileMenuButtonRef.current?.focus();
      }
      return;
    }

    wasMobileMenuOpenRef.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusFrame = window.requestAnimationFrame(() => {
      mobileDrawerCloseRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        return;
      }

      if (event.key === 'Tab' && mobileDrawerRef.current) {
        const focusables = Array.from(
          mobileDrawerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl = document.activeElement;

        if (event.shiftKey) {
          if (activeEl === first || !mobileDrawerRef.current.contains(activeEl)) {
            event.preventDefault();
            last.focus();
          }
        } else if (activeEl === last || !mobileDrawerRef.current.contains(activeEl)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    const desktopMediaQuery = window.matchMedia('(min-width: 768px)');
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    desktopMediaQuery.addEventListener('change', handleViewportChange);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      desktopMediaQuery.removeEventListener('change', handleViewportChange);
    };
  }, [mobileMenuOpen]);

  // 0. Check server /api/health Firebase & Gemini alignment
  useEffect(() => {
    if (!firebaseConfigStatus.isValid || firebaseInitError) return;
    let cancelled = false;

    const isRunAppHost =
      typeof window !== 'undefined' &&
      window.location.hostname.toLowerCase().endsWith('.run.app');

    fetch('/api/health', {
      credentials: isRunAppHost ? 'include' : 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        const contentType = res.headers.get('content-type') || '';
        const text = await res.text();
        if (isRunAppHost && /<title>\s*Cookie check\s*<\/title>/i.test(text)) {
          return { cookieCheckBlocked: true as const };
        }
        if (contentType.toLowerCase().includes('text/html') || !res.ok) return null;
        return JSON.parse(text) as {
          cookieCheckBlocked?: false;
          hasGeminiKey?: boolean;
          hasFirebaseProject?: boolean;
          firebaseProjectId?: string | null;
          hasStorageBucket?: boolean;
          storageBucket?: string | null;
          storageBucketAvailable?: boolean | null;
        };
      })
      .then((health) => {
        if (cancelled || !health) return;
        if ('cookieCheckBlocked' in health && health.cookieCheckBlocked) {
          if (isRunAppHost) {
            setServerHealthDiagnostic(
              'The browser preview host is blocking background API cookies (Cookie check). Open this app in a new tab or allow third-party cookies for *.run.app so receipt scanning can reach the server.'
            );
          }
          return;
        }
        if (health.storageBucketAvailable === false) {
          markStorageBucketUnavailable(
            health.storageBucket || resolvedFirebaseConfig.storageBucket
          );
        } else if (health.storageBucketAvailable === true) {
          clearStorageBucketUnavailable();
        }
        const warnings: string[] = [];
        if (firebaseConfigStatus.warningMessage) {
          warnings.push(firebaseConfigStatus.warningMessage);
        }
        if (!health.hasFirebaseProject) {
          warnings.push(
            'Server Firebase authentication is not configured yet (missing projectId). Receipt scanning will return an auth setup error until configured.'
          );
        } else if (
          health.firebaseProjectId &&
          resolvedFirebaseConfig.projectId &&
          health.firebaseProjectId !== resolvedFirebaseConfig.projectId
        ) {
          warnings.push(
            `Firebase project mismatch: browser uses "${resolvedFirebaseConfig.projectId}", while server verifies tokens for "${health.firebaseProjectId}". Sync VITE_FIREBASE_PROJECT_ID and FIREBASE_PROJECT_ID / firebase-applet-config.json.`
          );
        }
        if (!health.hasGeminiKey) {
          warnings.push(
            'GEMINI_API_KEY is missing on the server. Receipt scanning requires a Gemini API key in server secrets.'
          );
        }
        setServerHealthDiagnostic(warnings.length > 0 ? warnings.join(' ') : null);
      })
      .catch(() => {
        // Ignore transient health-check network errors; actual API calls report explicit status
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // 1. Auth readiness gate
  useEffect(() => {
    if (!firebaseConfigStatus.isValid || firebaseInitError || !auth) {
      setAuthReady(true);
      return;
    }

    const unsub = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        if (!nextUser) {
          cleanupDraftPreviewUrl();
          batchQueue.clearBatch();
          autoOpenedSingleIdRef.current = null;
          setEditor({ open: false });
          setCreateMonthOpen(false);
          setMobileMenuOpen(false);
          setLedgerReady(false);
          setReceipts([]);
          setLineItems([]);
          setBudgetPeriods([]);
          setItemAliases([]);
          setSelectedMonthKey('');
        }
      },
      (err) => {
        setAuthError(formatFirebaseAuthError(err));
        setAuthReady(true);
      }
    );
    return unsub;
  }, [batchQueue.clearBatch]);

  // 2. Ensure account ledger doc exists (fresh account without dummy data)
  useEffect(() => {
    if (!authReady || !user || !db) return;
    let cancelled = false;
    setLoadingLedger(true);
    setSyncError(null);

    ensureAccountLedger(user.uid, user.displayName)
      .then(() => {
        if (!cancelled) {
          setLedgerReady(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSyncError(formatFirestoreSyncError(err));
          setLoadingLedger(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // 3. Subscribe directly to the signed-in account's ledger collections
  useEffect(() => {
    if (!authReady || !user || !ledgerReady || !db) return;
    setLoadingLedger(true);
    let receivedSnapshot = false;

    const unsubscribe = subscribeToAccountLedger(
      user.uid,
      (partial) => {
        if (partial.receipts !== undefined) setReceipts(partial.receipts);
        if (partial.lineItems !== undefined) setLineItems(partial.lineItems);
        if (partial.budgetPeriods !== undefined) setBudgetPeriods(partial.budgetPeriods);
        if (partial.itemAliases !== undefined) setItemAliases(partial.itemAliases);

        if (!receivedSnapshot) {
          receivedSnapshot = true;
          setLoadingLedger(false);
        }
      },
      (err) => {
        setSyncError(formatFirestoreSyncError(err));
        setLoadingLedger(false);
      }
    );

    return unsubscribe;
  }, [authReady, user, ledgerReady]);

  // 4. Deterministic rollover chain synced in integer fils
  const syncedBudgetPeriods = useMemo(
    () => syncBudgetRolloverChain(budgetPeriods, receipts),
    [budgetPeriods, receipts]
  );

  // Keep selectedMonthKey synced to available monthly keys
  const availableMonthlyKeys = useMemo(
    () => getAvailableMonthlyKeys(receipts, syncedBudgetPeriods),
    [receipts, syncedBudgetPeriods]
  );

  useEffect(() => {
    if (availableMonthlyKeys.length === 0) {
      if (selectedMonthKey !== '') setSelectedMonthKey('');
    } else if (!selectedMonthKey || !availableMonthlyKeys.includes(selectedMonthKey)) {
      setSelectedMonthKey(availableMonthlyKeys[availableMonthlyKeys.length - 1]);
    }
  }, [availableMonthlyKeys, selectedMonthKey]);

  const closeEditor = (nextTab?: PrimaryTab) => {
    cleanupDraftPreviewUrl();
    setRetryScanError(null);
    setRetryingStrongerModel(false);
    setMobileMenuOpen(false);
    setEditor({ open: false });
    if (nextTab) {
      setActiveTab(nextTab);
    }
  };

  const startBackgroundStorageUpload = (params: {
    uid: string;
    draftReceiptId: string;
    file: File;
    localPreviewUrl: string;
  }) => {
    const uploadToken = ++activeUploadTokenRef.current;
    latestUploadedPhotoRef.current = null;

    setEditor((prev) => {
      if (!prev.open) return prev;
      if (prev.localPreviewUrl !== params.localPreviewUrl) return prev;
      return {
        ...prev,
        uploadingPhoto: true,
        storageFallbackNotice: null,
      };
    });

    const uploadPromise = attachReceiptPhotoWithFallback({
      uid: params.uid,
      draftReceiptId: params.draftReceiptId,
      file: params.file,
      existingLocalPreviewUrl: params.localPreviewUrl,
    })
      .then((attachment) => {
        if (uploadToken !== activeUploadTokenRef.current) return;
        if (attachment.storedInCloud && attachment.imageUrl) {
          latestUploadedPhotoRef.current = {
            token: uploadToken,
            imageUrl: attachment.imageUrl,
            imagePath: attachment.imagePath,
          };
        }

        setEditor((prev) => {
          if (!prev.open) return prev;
          if (prev.localPreviewUrl !== params.localPreviewUrl) return prev;

          if (attachment.storedInCloud && attachment.imageUrl) {
            return {
              ...prev,
              uploadingPhoto: false,
              pendingImageUrl: attachment.imageUrl,
              pendingImagePath: attachment.imagePath,
              receipt: {
                ...prev.receipt,
                imageUrl: attachment.imageUrl,
                imagePath: attachment.imagePath,
              },
              storageFallbackNotice: null,
            };
          }

          return {
            ...prev,
            uploadingPhoto: false,
            storageFallbackNotice: attachment.fallbackReason ?? null,
          };
        });
      })
      .finally(() => {
        if (activeUploadPromiseRef.current === uploadPromise) {
          activeUploadPromiseRef.current = null;
        }
      });

    activeUploadPromiseRef.current = uploadPromise;
  };

  const handleEditorAttachOrReplacePhoto = (file: File) => {
    if (!user || !editor.open) return;

    revokeCurrentBlobPreview();
    const localPreviewUrl = URL.createObjectURL(file);
    activeDraftPreviewRef.current = localPreviewUrl;
    const targetReceiptId = editor.receipt.id;

    setEditor((prev) => {
      if (!prev.open) return prev;
      return {
        ...prev,
        ...(prev.mode === 'create' ? { strongerModelUsed: false } : {}),
        draftFile: file,
        localPreviewUrl,
        pendingImageUrl: undefined,
        pendingImagePath: undefined,
        uploadingPhoto: true,
        storageFallbackNotice: null,
      };
    });

    startBackgroundStorageUpload({
      uid: user.uid,
      draftReceiptId: targetReceiptId,
      file,
      localPreviewUrl,
    });
  };

  const handleEditorRetryPhotoUpload = () => {
    if (!user || !editor.open || !editor.draftFile || !editor.localPreviewUrl) return;
    clearStorageBucketUnavailable();
    startBackgroundStorageUpload({
      uid: user.uid,
      draftReceiptId: editor.receipt.id,
      file: editor.draftFile,
      localPreviewUrl: editor.localPreviewUrl,
    });
  };

  const handleSignIn = async () => {
    if (!firebaseConfigStatus.isValid || firebaseInitError || !auth) {
      setAuthError(
        firebaseInitError ||
          firebaseConfigStatus.errorMessage ||
          'Firebase configuration is incomplete.'
      );
      return;
    }

    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setMobileMenuOpen(false);
    closeEditor();
    setCreateMonthOpen(false);
    if (auth) {
      await signOut(auth);
    }
  };

  const openBatchItemInEditor = (item: BatchQueueItem) => {
    if (!user || !item.parsed || !item.preparedFile || !item.localPreviewUrl) return;
    cleanupDraftPreviewUrl();
    setRetryScanError(null);

    const draft = buildDraftFromParsedReceipt({
      draftReceiptId: item.draftReceiptId,
      parsed: item.parsed,
      aliases: itemAliases,
      imageUrl: item.imageUrl,
      imagePath: item.imagePath,
    });

    const alreadyUploaded = Boolean(item.imageUrl);
    const hasStorageFallback = Boolean(item.storageWarning);

    setEditor({
      open: true,
      mode: 'create',
      draftSource: 'ai-scan',
      draftKey: Date.now(),
      batchItemId: item.id,
      receipt: draft.receipt,
      items: draft.items,
      learnedAliasByItemId: draft.learnedAliasByItemId,
      scanMissingFlags: draft.missingFlags,
      strongerModelUsed: Boolean(item.highAccuracy || item.parsed?.modelUsed === 'gemini-helium'),
      draftFile: item.preparedFile,
      localPreviewUrl: item.localPreviewUrl,
      pendingImageUrl: item.imageUrl,
      pendingImagePath: item.imagePath,
      uploadingPhoto: !alreadyUploaded && !hasStorageFallback,
      storageFallbackNotice: item.storageWarning ?? null,
      returnTab: 'scan',
    });

    if (!alreadyUploaded && !hasStorageFallback) {
      startBackgroundStorageUpload({
        uid: user.uid,
        draftReceiptId: item.draftReceiptId,
        file: item.preparedFile,
        localPreviewUrl: item.localPreviewUrl,
      });
    }
  };

  const findNextReadyBatchItem = (afterItemId?: string): BatchQueueItem | undefined => {
    const list = batchQueue.items;
    if (list.length === 0) return undefined;
    const startIdx = afterItemId ? list.findIndex((it) => it.id === afterItemId) : -1;
    for (let offset = 1; offset <= list.length; offset += 1) {
      const candidate = list[(startIdx + offset) % list.length];
      if (candidate.id !== afterItemId && candidate.status === 'ready') {
        return candidate;
      }
    }
    return undefined;
  };

  const handleReviewBatchItem = (itemId: string) => {
    const target = batchQueue.items.find((it) => it.id === itemId && it.status === 'ready');
    if (target) {
      openBatchItemInEditor(target);
    }
  };

  const handleStartBatchReview = () => {
    const firstReady = batchQueue.items.find((it) => it.status === 'ready');
    if (firstReady) {
      openBatchItemInEditor(firstReady);
    }
  };

  const handleManualFromBatchItem = (item: BatchQueueItem) => {
    const fileToUse = item.preparedFile ?? item.rawFile;
    const hasUploadedPhoto = Boolean(item.imageUrl);
    if (!hasUploadedPhoto && !item.localPreviewUrl && !fileToUse) {
      handleOpenManualEditor(undefined, undefined, 'scan');
      return;
    }
    cleanupDraftPreviewUrl();
    setRetryScanError(null);

    let resolvedPreviewUrl = item.localPreviewUrl ?? item.imageUrl;
    if (!resolvedPreviewUrl && fileToUse) {
      resolvedPreviewUrl = URL.createObjectURL(fileToUse);
      activeDraftPreviewRef.current = resolvedPreviewUrl;
    }

    const alreadyUploaded = Boolean(item.imageUrl);
    const hasStorageFallback = Boolean(item.storageWarning);
    const shouldUploadInBackground =
      !alreadyUploaded && !hasStorageFallback && Boolean(fileToUse && resolvedPreviewUrl);

    const baseReceipt: Receipt = {
      id: item.draftReceiptId,
      merchant: '',
      purchaseDate: buildDefaultPurchaseDateForMonth(selectedMonthKey),
      currency: 'AED',
      paymentMethod: 'card',
      paymentBreakdown: { cashAmount: 0, cardAmount: 0 },
      subtotal: 0,
      tax: 0,
      taxInclusive: true,
      total: 0,
      notes: '',
      ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
      ...(item.imagePath ? { imagePath: item.imagePath } : {}),
    };

    if (user) {
      setEditor({
        open: true,
        mode: 'create',
        draftSource: 'manual',
        draftKey: Date.now(),
        batchItemId: item.id,
        receipt: baseReceipt,
        draftFile: fileToUse,
        localPreviewUrl: resolvedPreviewUrl,
        pendingImageUrl: item.imageUrl,
        pendingImagePath: item.imagePath,
        uploadingPhoto: shouldUploadInBackground,
        storageFallbackNotice: item.storageWarning ?? null,
        returnTab: 'scan',
      });

      if (shouldUploadInBackground && fileToUse && resolvedPreviewUrl) {
        startBackgroundStorageUpload({
          uid: user.uid,
          draftReceiptId: item.draftReceiptId,
          file: fileToUse,
          localPreviewUrl: resolvedPreviewUrl,
        });
      }
    }
  };

  // Single-bill fast path: automatically open editor when a 1-bill scan finishes
  useEffect(() => {
    if (batchQueue.items.length === 0) {
      autoOpenedSingleIdRef.current = null;
      return;
    }
    if (
      batchQueue.items.length === 1 &&
      !editor.open &&
      activeTab === 'scan'
    ) {
      const only = batchQueue.items[0];
      if (only.status === 'ready' && autoOpenedSingleIdRef.current !== only.id) {
        autoOpenedSingleIdRef.current = only.id;
        openBatchItemInEditor(only);
      }
    }
  }, [batchQueue.items, editor.open, activeTab]);

  const billEditorBatchContext = useMemo<BillEditorBatchContext | undefined>(() => {
    if (
      !editor.open ||
      editor.mode !== 'create' ||
      !editor.batchItemId ||
      batchQueue.items.length <= 1
    ) {
      return undefined;
    }

    const totalCount = batchQueue.items.length;
    const idx = batchQueue.items.findIndex((it) => it.id === editor.batchItemId);
    const currentNumber = idx >= 0 ? idx + 1 : 1;
    const otherReady = batchQueue.items.filter(
      (it) => it.id !== editor.batchItemId && it.status === 'ready'
    );
    const pendingCount = batchQueue.items.filter(
      (it) => it.id !== editor.batchItemId && isBatchItemActiveStatus(it.status)
    ).length;

    return {
      currentNumber,
      totalCount,
      readyAfterCurrent: otherReady.length,
      pendingCount,
      onBackToQueue: () => closeEditor('scan'),
      onSkipToNext:
        otherReady.length > 0
          ? () => {
              const next = findNextReadyBatchItem(editor.batchItemId);
              if (next) openBatchItemInEditor(next);
            }
          : undefined,
    };
  }, [editor, batchQueue.items]);

  const handleOpenManualEditor = (
    photoDraft?: {
      file: File;
      localPreviewUrl: string;
    },
    targetMonthKey?: string,
    returnTab: PrimaryTab = 'scan'
  ) => {
    cleanupDraftPreviewUrl();
    setRetryScanError(null);

    const draftReceiptId = `rec-${Date.now().toString(36)}`;
    const baseReceipt: Receipt = {
      id: draftReceiptId,
      merchant: '',
      purchaseDate: buildDefaultPurchaseDateForMonth(targetMonthKey ?? selectedMonthKey),
      currency: 'AED',
      paymentMethod: 'card',
      paymentBreakdown: { cashAmount: 0, cardAmount: 0 },
      subtotal: 0,
      tax: 0,
      taxInclusive: true,
      total: 0,
      notes: '',
    };

    if (photoDraft && user) {
      activeDraftPreviewRef.current = photoDraft.localPreviewUrl;
      setEditor({
        open: true,
        mode: 'create',
        draftSource: 'manual',
        draftKey: Date.now(),
        receipt: baseReceipt,
        draftFile: photoDraft.file,
        localPreviewUrl: photoDraft.localPreviewUrl,
        uploadingPhoto: true,
        storageFallbackNotice: null,
        returnTab,
      });

      startBackgroundStorageUpload({
        uid: user.uid,
        draftReceiptId,
        file: photoDraft.file,
        localPreviewUrl: photoDraft.localPreviewUrl,
      });
      return;
    }

    setEditor({
      open: true,
      mode: 'create',
      draftSource: 'manual',
      draftKey: Date.now(),
      receipt: baseReceipt,
      uploadingPhoto: false,
      returnTab,
    });
  };

  const handleRetryStrongerModelFromEditor = async () => {
    if (
      !editor.open ||
      editor.mode !== 'create' ||
      !editor.draftFile ||
      editor.strongerModelUsed
    ) {
      return;
    }

    const currentBatchItemId = editor.batchItemId;
    setRetryingStrongerModel(true);
    setRetryScanError(null);
    try {
      const parsed = await parseReceiptImageFile({
        file: editor.draftFile,
        currency: 'AED',
        highAccuracy: true,
      });

      if (currentBatchItemId) {
        batchQueue.markItemReadyParsed(currentBatchItemId, parsed);
      }

      setEditor((prev) => {
        if (!prev.open || prev.mode !== 'create') return prev;
        const draftReceiptId = prev.receipt.id;
        const draft = buildDraftFromParsedReceipt({
          draftReceiptId,
          parsed,
          aliases: itemAliases,
          imageUrl: prev.pendingImageUrl ?? prev.receipt.imageUrl,
          imagePath: prev.pendingImagePath ?? prev.receipt.imagePath,
        });
        return {
          ...prev,
          draftSource: 'ai-scan',
          draftKey: prev.draftKey + 1,
          receipt: draft.receipt,
          items: draft.items,
          learnedAliasByItemId: draft.learnedAliasByItemId,
          scanMissingFlags: draft.missingFlags,
          strongerModelUsed: true,
        };
      });
    } catch (err) {
      if (err instanceof ReceiptScanError) {
        const category = classifyScanError(err.status, err.code);
        const prefix =
          category === 'auth'
            ? 'Sign-in / session verification issue'
            : category === 'config'
              ? 'Server / Firebase configuration issue'
              : 'Re-read failed';
        setRetryScanError(
          `${prefix} (HTTP ${err.status}${err.code ? ` · ${err.code}` : ''}): ${err.serverMessage}`
        );
      } else {
        setRetryScanError(
          err instanceof Error
            ? err.message
            : 'Stronger model re-read failed. You can still edit any lines manually below.'
        );
      }
    } finally {
      setRetryingStrongerModel(false);
    }
  };

  const handleSaveFromEditor = async (
    params: {
      receipt: Receipt;
      isNewReceipt: boolean;
      items: LineItem[];
      existingItemIds: Set<string>;
      deletedItemIds: string[];
    },
    options?: {
      afterSave?: 'ledger' | 'scan-another' | 'save-next' | 'batch-queue';
      scanAnother?: boolean;
    }
  ) => {
    if (!user) return;
    const currentBatchItemId =
      editor.open && editor.mode === 'create' ? editor.batchItemId : undefined;
    const afterSave =
      options?.afterSave ?? (options?.scanAnother ? 'scan-another' : 'ledger');

    setEditorBusy(true);
    try {
      // If a newly attached/replaced photo upload is still in flight, await completion so the cloud URL persists on Save
      const tokenAtSaveStart = activeUploadTokenRef.current;
      if (activeUploadPromiseRef.current) {
        await activeUploadPromiseRef.current;
      }

      const freshUpload =
        latestUploadedPhotoRef.current &&
        latestUploadedPhotoRef.current.token === tokenAtSaveStart
          ? latestUploadedPhotoRef.current
          : null;

      const resolvedImageUrl =
        freshUpload?.imageUrl ??
        (editor.open ? editor.pendingImageUrl ?? editor.receipt.imageUrl : undefined) ??
        params.receipt.imageUrl;

      const resolvedImagePath =
        freshUpload?.imagePath ??
        (editor.open ? editor.pendingImagePath ?? editor.receipt.imagePath : undefined) ??
        params.receipt.imagePath;

      const resolvedReceipt: Receipt = resolvedImageUrl
        ? {
            ...params.receipt,
            imageUrl: resolvedImageUrl,
            ...(resolvedImagePath ? { imagePath: resolvedImagePath } : {}),
          }
        : params.receipt;

      await saveReceiptWithItems({
        uid: user.uid,
        receipt: resolvedReceipt,
        isNewReceipt: params.isNewReceipt,
        items: params.items,
        existingItemIds: params.existingItemIds,
        deletedItemIds: params.deletedItemIds,
        existingAliases: itemAliases,
      });

      const monthKey = getPeriodKeyFromDate(resolvedReceipt.purchaseDate, 'monthly');
      if (monthKey) {
        setSelectedMonthKey(monthKey);
      }

      const actionLabel = params.isNewReceipt ? 'Added' : 'Updated';
      const msg =
        afterSave === 'scan-another'
          ? `${actionLabel} ${resolvedReceipt.merchant} (${formatAED(resolvedReceipt.total)}). Ready for your next bill.`
          : `${actionLabel} ${resolvedReceipt.merchant} (${formatAED(resolvedReceipt.total)}).`;
      setLedgerBanner(msg);
      setScanNotice(msg);

      if (currentBatchItemId) {
        batchQueue.markItemSaved(currentBatchItemId);
        const nextReady = findNextReadyBatchItem(currentBatchItemId);
        const hasOtherUnsaved = batchQueue.items.some(
          (it) => it.id !== currentBatchItemId && it.status !== 'saved'
        );

        if (afterSave === 'save-next') {
          if (nextReady) {
            openBatchItemInEditor(nextReady);
          } else if (hasOtherUnsaved) {
            closeEditor('scan');
          } else {
            batchQueue.clearBatch();
            closeEditor('ledger');
          }
          return;
        }

        if (afterSave === 'batch-queue') {
          closeEditor('scan');
          return;
        }

        if (!hasOtherUnsaved) {
          batchQueue.clearBatch();
        }
        closeEditor(afterSave === 'scan-another' ? 'scan' : 'ledger');
        return;
      }

      closeEditor(afterSave === 'scan-another' ? 'scan' : 'ledger');
    } finally {
      setEditorBusy(false);
    }
  };

  const handleDeleteFromEditor = async (receiptId: string, itemIds: string[]) => {
    if (!user) return;
    setEditorBusy(true);
    try {
      await deleteReceiptWithItems(user.uid, receiptId, itemIds);
      setLedgerBanner('Deleted bill from your ledger.');
      closeEditor('ledger');
    } finally {
      setEditorBusy(false);
    }
  };

  const handleUpdateBudgetPeriod = async (updated: BudgetPeriod) => {
    if (!user) return;
    await updateBudgetPeriodRecord(user.uid, updated);
  };

  const handleCreateMonthlyPeriod = async (
    newPeriod: BudgetPeriod,
    options?: { openAddBill?: boolean }
  ) => {
    if (!user) return;
    await createMonthlyBudgetPeriod(user.uid, newPeriod);
    setSelectedMonthKey(newPeriod.periodKey);

    const monthLabel = getPeriodLabel(newPeriod.periodKey, 'monthly');
    if (options?.openAddBill) {
      setLedgerBanner(
        `Created ${monthLabel} (${formatAED(newPeriod.budgetAmount)} target). Add your first bill below.`
      );
      handleOpenManualEditor(undefined, newPeriod.periodKey, 'ledger');
    } else {
      setLedgerBanner(
        `Created ${monthLabel} with a ${formatAED(newPeriod.budgetAmount)} budget target.`
      );
      setActiveTab('ledger');
    }
  };

  const handleClearAllData = async () => {
    if (!user) return;
    await clearAllLedgerData(user.uid);
    setSelectedMonthKey('');
    setScanNotice(null);
    setLedgerBanner('All ledger data cleared. Create your first month to start fresh.');
  };

  if (!firebaseConfigStatus.isValid || firebaseInitError || !auth || !db) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] text-[#1C201E] flex items-center justify-center p-4 sm:p-6">
        <main className="w-full max-w-lg bg-white border border-[#FECDCA] rounded-xl p-6 sm:p-10 space-y-5">
          <div className="flex items-start gap-3 text-[#912018]">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-1" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold text-[#1C201E]">
                Firebase Configuration Required
              </h1>
              <p className="text-base text-[#525853] leading-relaxed">
                Home Ledger could not initialize Firebase with the current configuration.
              </p>
            </div>
          </div>

          <div
            role="alert"
            className="p-4 rounded-lg bg-[#FEF3F2] border border-[#FECDCA] text-sm sm:text-base text-[#912018]"
          >
            {firebaseInitError || firebaseConfigStatus.errorMessage}
          </div>

          <p className="text-sm text-[#525853]">
            Verify <span className="font-mono">firebase-applet-config.json</span> or your{' '}
            <span className="font-mono">VITE_FIREBASE_*</span> environment variables and reload the page.
          </p>
        </main>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] text-[#1C201E] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="font-display text-2xl font-semibold">Home Ledger</p>
          <p className="text-base text-[#525853]">Opening your household book...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] text-[#1C201E] flex items-center justify-center p-4 sm:p-6">
        <main className="w-full max-w-lg bg-white border border-[#E5E0D8] rounded-xl p-6 sm:p-10 space-y-6">
          <div className="space-y-2">
            <h1 className="font-display text-3xl font-bold text-[#1C201E]">
              Home Ledger
            </h1>
            <p className="text-base text-[#525853] leading-relaxed">
              A calm, line-by-line household bill and budget book in AED. Sign in with your
              Google account to save and sync your family&apos;s ledger across devices.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="p-4 rounded-lg bg-[#FEF3F2] border border-[#FECDCA] text-base text-[#912018]"
            >
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={signingIn}
            onClick={handleSignIn}
            className="w-full min-h-[52px] px-6 py-3 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            {signingIn ? 'Signing in...' : 'Sign in with Google'}
          </button>

          <p className="text-sm text-[#6B716B]">
            Your ledger starts completely fresh—create your first month, scan receipts with AED
            VAT-inclusive math, and track monthly rollover automatically.
          </p>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1C201E] flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#1E6B4B] focus:text-white focus:font-semibold"
      >
        Skip to main content
      </a>

      {/* Top Navigation Bar */}
      <header
        aria-hidden={mobileMenuOpen || undefined}
        className="sticky top-0 z-30 bg-[#FAF8F4]/95 backdrop-blur-sm border-b border-[#E5E0D8] pt-[env(safe-area-inset-top)]"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-3 sm:gap-8">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              ref={mobileMenuButtonRef}
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden min-w-[44px] min-h-[44px] -ml-2 inline-flex items-center justify-center rounded-lg text-[#1C201E] hover:bg-[#EFEBE2] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <Menu className="w-6 h-6" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => closeEditor('ledger')}
              className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#1C201E] whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] rounded"
            >
              Home Ledger
            </button>
          </div>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
            {TABS.map((tab) => {
              const active = !editor.open && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => closeEditor(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[44px] px-2 py-2 text-base font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                    active
                      ? 'border-[#1E6B4B] text-[#1E6B4B] font-semibold'
                      : 'border-transparent text-[#525853] hover:text-[#1C201E]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSignOut}
              aria-label={`Sign out (${user.email ?? 'account'})`}
              title={`Signed in as ${user.email ?? 'Google User'} — Sign out`}
              className="min-h-[44px] px-3 py-2 rounded-lg border border-[#DCD6CC] bg-white text-sm font-medium text-[#525853] hover:text-[#1C201E] hover:bg-[#F3EFE7] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>

            <button
              type="button"
              onClick={() => closeEditor('scan')}
              className="min-h-[44px] px-3 sm:px-4 py-2 rounded-lg bg-[#1E6B4B] text-white text-sm sm:text-base font-semibold hover:bg-[#17543B] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              + Add Bill
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        id="main-content"
        aria-hidden={mobileMenuOpen || undefined}
        className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-12"
      >
        {syncError && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-base text-[#912018]"
          >
            {syncError}
          </div>
        )}

        {loadingLedger && !ledgerReady ? (
          <div className="space-y-4 py-4" aria-busy="true" aria-label="Loading household ledger">
            <div className="h-10 w-64 bg-[#EFEBE2] rounded-lg animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-28 bg-white border border-[#E5E0D8] rounded-xl animate-pulse" />
              ))}
            </div>
            <div className="h-64 bg-white border border-[#E5E0D8] rounded-xl animate-pulse" />
          </div>
        ) : editor.open ? (
          <BillEditorScreen
            key={editor.draftKey}
            mode={editor.mode}
            draftSource={editor.mode === 'create' ? editor.draftSource : 'manual'}
            initialReceipt={editor.receipt}
            initialItems={editor.items}
            learnedAliasByItemId={
              editor.mode === 'create' ? editor.learnedAliasByItemId : undefined
            }
            scanMissingFlags={
              editor.mode === 'create' ? editor.scanMissingFlags : undefined
            }
            receiptImageUrl={
              editor.localPreviewUrl || editor.pendingImageUrl || editor.receipt.imageUrl
            }
            receiptImageStoredInCloud={Boolean(
              editor.pendingImageUrl || editor.receipt.imageUrl
            )}
            uploadingPhoto={Boolean(editor.uploadingPhoto)}
            storageFallbackNotice={editor.storageFallbackNotice ?? null}
            onAttachOrReplacePhoto={handleEditorAttachOrReplacePhoto}
            onRetryPhotoUpload={
              editor.draftFile ? handleEditorRetryPhotoUpload : undefined
            }
            canRetryStrongerModel={
              editor.mode === 'create' &&
              Boolean(editor.draftFile) &&
              !editor.strongerModelUsed
            }
            retryingScan={retryingStrongerModel}
            retryScanError={retryScanError}
            onRetryStrongerModel={handleRetryStrongerModelFromEditor}
            itemAliases={itemAliases}
            busy={editorBusy}
            batchContext={billEditorBatchContext}
            onSave={handleSaveFromEditor}
            onDelete={editor.mode === 'edit' ? handleDeleteFromEditor : undefined}
            onCancel={() => closeEditor(editor.returnTab)}
          />
        ) : (
          <>
            {activeTab === 'scan' && (
              <ScanBillTab
                batchItems={batchQueue.items}
                onEnqueueFiles={batchQueue.enqueueFiles}
                onReviewBatchItem={handleReviewBatchItem}
                onStartBatchReview={handleStartBatchReview}
                onRetryBatchItem={batchQueue.retryItem}
                onRemoveBatchItem={batchQueue.removeItem}
                onManualFromBatchItem={handleManualFromBatchItem}
                onClearBatch={() => {
                  autoOpenedSingleIdRef.current = null;
                  batchQueue.clearBatch();
                }}
                onOpenManualEditor={handleOpenManualEditor}
                onGoToLedger={() => setActiveTab('ledger')}
                savedNotice={scanNotice}
                onClearNotice={() => setScanNotice(null)}
                configDiagnostic={serverHealthDiagnostic}
                onReSignIn={() => void handleSignOut()}
              />
            )}

            {activeTab === 'ledger' && (
              <LedgerTab
                receipts={receipts}
                lineItems={lineItems}
                budgetPeriods={syncedBudgetPeriods}
                selectedMonthKey={selectedMonthKey}
                onSelectMonthKey={setSelectedMonthKey}
                onEditReceipt={(receipt, items) => {
                  cleanupDraftPreviewUrl();
                  setEditor({
                    open: true,
                    mode: 'edit',
                    draftKey: Date.now(),
                    receipt,
                    items,
                    uploadingPhoto: false,
                    returnTab: 'ledger',
                  });
                }}
                onGoToScan={() => setActiveTab('scan')}
                onAddManualBill={(monthKey) =>
                  handleOpenManualEditor(undefined, monthKey, 'ledger')
                }
                onOpenCreateMonth={() => setCreateMonthOpen(true)}
                statusBanner={ledgerBanner}
                onDismissBanner={() => setLedgerBanner(null)}
              />
            )}

            {activeTab === 'budgets' && (
              <BudgetsGrowthTab
                accountEmail={user.email}
                receipts={receipts}
                lineItems={lineItems}
                budgetPeriods={syncedBudgetPeriods}
                selectedMonthKey={selectedMonthKey}
                onSelectMonthKey={setSelectedMonthKey}
                onUpdateBudgetPeriod={handleUpdateBudgetPeriod}
                onCreateBudgetPeriod={(created) =>
                  handleCreateMonthlyPeriod(created, { openAddBill: false })
                }
                onOpenCreateMonth={() => setCreateMonthOpen(true)}
                onClearAllData={handleClearAllData}
              />
            )}
          </>
        )}
      </main>

      <CreateNewMonthModal
        open={createMonthOpen}
        receipts={receipts}
        budgetPeriods={syncedBudgetPeriods}
        existingMonthlyKeys={availableMonthlyKeys}
        onCreateMonth={handleCreateMonthlyPeriod}
        onClose={() => setCreateMonthOpen(false)}
      />

      {/* Mobile Slide-Out Navigation Drawer */}
      <div
        className={`md:hidden fixed inset-0 z-50 transition-[visibility] duration-200 ${
          mobileMenuOpen ? 'visible pointer-events-auto' : 'invisible pointer-events-none'
        }`}
        aria-hidden={!mobileMenuOpen}
      >
        {/* Backdrop */}
        <div
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
          className={`fixed inset-0 bg-[#1C201E]/45 backdrop-blur-[1px] transition-opacity duration-200 ${
            mobileMenuOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Slide-Out Panel */}
        <aside
          ref={mobileDrawerRef}
          id="mobile-nav-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
          className={`relative z-10 w-[min(82vw,20rem)] max-w-xs h-full bg-[#FAF8F4] border-r border-[#E5E0D8] shadow-2xl flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform duration-200 ease-out ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="px-4 py-3.5 border-b border-[#E5E0D8] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-display text-lg font-bold tracking-tight text-[#1C201E]">
                Home Ledger
              </p>
              {user.email && (
                <p className="text-xs text-[#525853] truncate">{user.email}</p>
              )}
            </div>
            <button
              ref={mobileDrawerCloseRef}
              type="button"
              tabIndex={mobileMenuOpen ? 0 : -1}
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#525853] hover:text-[#1C201E] hover:bg-[#EFEBE2] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <nav
            aria-label="Mobile navigation"
            className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = !editor.open && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  tabIndex={mobileMenuOpen ? 0 : -1}
                  onClick={() => closeEditor(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-h-[48px] px-3.5 py-3 rounded-xl flex items-center gap-3 text-left text-base transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                    active
                      ? 'bg-[#EBF5F0] text-[#1E6B4B] border border-[#B7DEC9] font-semibold'
                      : 'text-[#1C201E] hover:bg-[#EFEBE2] border border-transparent font-medium'
                  }`}
                >
                  <Icon
                    className="w-5 h-5 shrink-0"
                    strokeWidth={active ? 2.3 : 1.9}
                    aria-hidden="true"
                  />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="px-4 py-4 border-t border-[#E5E0D8] space-y-2.5">
            <button
              type="button"
              tabIndex={mobileMenuOpen ? 0 : -1}
              onClick={() => closeEditor('scan')}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Bill</span>
            </button>

            <button
              type="button"
              tabIndex={mobileMenuOpen ? 0 : -1}
              onClick={handleSignOut}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#DCD6CC] bg-white text-sm font-medium text-[#525853] hover:text-[#1C201E] hover:bg-[#F3EFE7] transition-colors inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

