import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Split,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatFirestoreSyncError } from '../lib/firebaseErrors';
import {
  prepareReceiptImageFile,
  RECEIPT_FILE_ACCEPT,
  ScanDraftMissingFlags,
} from '../lib/receiptScanner';
import {
  CATEGORY_TAXONOMY,
  CategoryName,
  ItemAlias,
  LineItem,
  PaymentMethod,
  Receipt,
  SubTypeName,
} from '../types/ledger';
import {
  computeReceiptMathCheck,
  findMatchingItemAlias,
  formatFilsAsAED,
  fromFils,
  roundCurrency,
  toDateInputValue,
  toFils,
} from '../utils/ledgerCalculations';
import { ConfirmDialog } from './ConfirmDialog';

export interface BillEditorBatchContext {
  currentNumber: number;
  totalCount: number;
  readyAfterCurrent: number;
  pendingCount: number;
  onBackToQueue: () => void;
  onSkipToNext?: () => void;
}

interface BillEditorScreenProps {
  mode: 'create' | 'edit';
  draftSource?: 'manual' | 'ai-scan';
  initialReceipt?: Receipt;
  initialItems?: LineItem[];
  learnedAliasByItemId?: Record<string, string>;
  scanMissingFlags?: ScanDraftMissingFlags;
  receiptImageUrl?: string;
  receiptImageStoredInCloud?: boolean;
  uploadingPhoto?: boolean;
  storageFallbackNotice?: string | null;
  onAttachOrReplacePhoto?: (file: File) => void;
  onRetryPhotoUpload?: () => void;
  canRetryStrongerModel?: boolean;
  retryingScan?: boolean;
  retryScanError?: string | null;
  onRetryStrongerModel?: () => Promise<void>;
  itemAliases: ItemAlias[];
  busy?: boolean;
  batchContext?: BillEditorBatchContext;
  onSave: (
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
  ) => Promise<void>;
  onDelete?: (receiptId: string, itemIds: string[]) => Promise<void>;
  onCancel: () => void;
}

interface DraftLineItem {
  id: string;
  isExisting: boolean;
  rawName: string;
  cleanName: string;
  quantityStr: string;
  unitPriceStr: string;
  lineTotalStr: string;
  category: CategoryName;
  subType: SubTypeName;
  initialCategory: CategoryName;
  initialSubType: SubTypeName;
  initialLearnedFromAlias?: string;
  manualCategoryOverride: boolean;
  learnedFromAlias?: string;
  wasPriceMissing?: boolean;
}

const CATEGORIES = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];

function makeEmptyDraftRow(index: number): DraftLineItem {
  return {
    id: `li-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    isExisting: false,
    rawName: '',
    cleanName: '',
    quantityStr: '1',
    unitPriceStr: '',
    lineTotalStr: '0.00',
    category: 'Groceries',
    subType: 'Dairy',
    initialCategory: 'Groceries',
    initialSubType: 'Dairy',
    manualCategoryOverride: false,
  };
}

export const BillEditorScreen: React.FC<BillEditorScreenProps> = ({
  mode,
  draftSource = 'manual',
  initialReceipt,
  initialItems = [],
  learnedAliasByItemId = {},
  scanMissingFlags,
  receiptImageUrl,
  receiptImageStoredInCloud = false,
  uploadingPhoto = false,
  storageFallbackNotice,
  onAttachOrReplacePhoto,
  onRetryPhotoUpload,
  canRetryStrongerModel = false,
  retryingScan = false,
  retryScanError = null,
  onRetryStrongerModel,
  itemAliases,
  busy = false,
  batchContext,
  onSave,
  onDelete,
  onCancel,
}) => {
  const isScannedDraft = draftSource === 'ai-scan';
  const submitIntentRef = useRef<'ledger' | 'scan-another' | 'save-next' | 'batch-queue'>(
    'ledger'
  );
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [merchant, setMerchant] = useState(initialReceipt?.merchant ?? '');
  const [purchaseDate, setPurchaseDate] = useState(() => {
    if (initialReceipt) return toDateInputValue(initialReceipt.purchaseDate);
    return new Date().toISOString().slice(0, 10);
  });
  const [dateConfirmed, setDateConfirmed] = useState<boolean>(
    () => !(isScannedDraft && scanMissingFlags?.purchaseDate)
  );
  const [notes, setNotes] = useState(initialReceipt?.notes ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    initialReceipt?.paymentMethod === 'cash' ||
      initialReceipt?.paymentMethod === 'card' ||
      initialReceipt?.paymentMethod === 'split'
      ? initialReceipt.paymentMethod
      : isScannedDraft && initialReceipt?.paymentMethod === 'unknown'
        ? 'unknown'
        : 'card'
  );
  const [cashAmountStr, setCashAmountStr] = useState(
    initialReceipt ? initialReceipt.paymentBreakdown.cashAmount.toFixed(2) : '0.00'
  );
  const [cardAmountStr, setCardAmountStr] = useState(
    initialReceipt ? initialReceipt.paymentBreakdown.cardAmount.toFixed(2) : '0.00'
  );

  const [draftItems, setDraftItems] = useState<DraftLineItem[]>(() => {
    const missingSet = new Set(scanMissingFlags?.missingPriceItemIds ?? []);
    if (initialItems.length > 0) {
      return initialItems.map((item) => {
        const learnedAlias = learnedAliasByItemId[item.id];
        const priceMissing =
          isScannedDraft && (missingSet.has(item.id) || item.lineTotal <= 0);
        return {
          id: item.id,
          isExisting: mode === 'edit',
          rawName: item.rawName,
          cleanName: item.cleanName,
          quantityStr: String(item.quantity),
          unitPriceStr:
            priceMissing && item.unitPrice <= 0 ? '' : item.unitPrice.toFixed(2),
          lineTotalStr:
            priceMissing && item.lineTotal <= 0 ? '' : item.lineTotal.toFixed(2),
          category: item.category,
          subType: item.subType,
          initialCategory: item.category,
          initialSubType: item.subType,
          initialLearnedFromAlias: learnedAlias,
          manualCategoryOverride: mode === 'edit',
          learnedFromAlias: learnedAlias,
          wasPriceMissing: priceMissing,
        };
      });
    }
    return [makeEmptyDraftRow(0)];
  });

  const [deletedItemIds, setDeletedItemIds] = useState<string[]>([]);
  const [taxInclusive, setTaxInclusive] = useState<boolean>(
    initialReceipt?.taxInclusive ?? true
  );
  const [taxStr, setTaxStr] = useState(
    initialReceipt ? initialReceipt.tax.toFixed(2) : '0.00'
  );
  const [totalStr, setTotalStr] = useState(() => {
    if (!initialReceipt) return '0.00';
    if (
      isScannedDraft &&
      (scanMissingFlags?.total || initialReceipt.total <= 0)
    ) {
      return '';
    }
    return initialReceipt.total.toFixed(2);
  });
  const [touchedSubmit, setTouchedSubmit] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [photoExpanded, setPhotoExpanded] = useState(true);
  const [photoZoomOpen, setPhotoZoomOpen] = useState(false);
  const [convertingPhoto, setConvertingPhoto] = useState(false);
  const [photoValidationError, setPhotoValidationError] = useState<string | null>(null);

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoValidationError(null);
    setConvertingPhoto(true);
    try {
      const prepared = await prepareReceiptImageFile(file);
      setPhotoExpanded(true);
      onAttachOrReplacePhoto?.(prepared.file);
    } catch (err) {
      setPhotoValidationError(
        err instanceof Error
          ? err.message
          : 'Could not prepare that receipt photo. Please choose a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF image.'
      );
    } finally {
      setConvertingPhoto(false);
    }
  };

  const existingItemIds = useMemo(
    () => (mode === 'edit' ? new Set(initialItems.map((i) => i.id)) : new Set<string>()),
    [initialItems, mode]
  );

  const parsedLineTotals = useMemo(
    () =>
      draftItems.map((row) => {
        const val = Number(row.lineTotalStr);
        return Number.isFinite(val) && val >= 0 ? val : 0;
      }),
    [draftItems]
  );

  const parsedTax = useMemo(() => {
    const val = Number(taxStr);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [taxStr]);

  const parsedTotal = useMemo(() => {
    const val = Number(totalStr);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [totalStr]);

  const mathCheck = useMemo(
    () =>
      computeReceiptMathCheck(parsedLineTotals, parsedTax, parsedTotal, taxInclusive),
    [parsedLineTotals, parsedTax, parsedTotal, taxInclusive]
  );

  const splitCashFils = useMemo(() => {
    const n = Number(cashAmountStr);
    return Number.isFinite(n) && n >= 0 ? toFils(n) : -1;
  }, [cashAmountStr]);

  const splitCardFils = useMemo(() => {
    const n = Number(cardAmountStr);
    return Number.isFinite(n) && n >= 0 ? toFils(n) : -1;
  }, [cardAmountStr]);

  const splitMismatchFils =
    paymentMethod === 'split'
      ? splitCashFils < 0 || splitCardFils < 0
        ? null
        : mathCheck.receiptTotalFils - (splitCashFils + splitCardFils)
      : 0;

  const merchantError =
    touchedSubmit && merchant.trim().length < 2
      ? 'Please enter the shop or utility name (at least 2 letters).'
      : null;

  const dateError =
    touchedSubmit && !purchaseDate ? 'Please choose the bill date.' : null;

  const paymentMethodError =
    touchedSubmit && paymentMethod === 'unknown'
      ? 'Please pick whether this bill was paid by Card, Cash, or Split.'
      : null;

  const itemErrors = draftItems.map((row) => {
    if (!touchedSubmit) return null;
    if (row.cleanName.trim().length === 0) return 'Enter an item name.';
    const qty = Number(row.quantityStr);
    const price = row.unitPriceStr.trim() === '' ? 0 : Number(row.unitPriceStr);
    const lineTot = Number(row.lineTotalStr);
    if (!Number.isFinite(qty) || qty <= 0) return 'Quantity must be above 0.';
    if (!Number.isFinite(price) || price < 0) return 'Enter a valid unit price.';
    if (row.lineTotalStr.trim() === '' || !Number.isFinite(lineTot) || lineTot < 0) {
      return 'Enter a valid line total.';
    }
    return null;
  });

  const reviewIssues = useMemo(() => {
    if (!isScannedDraft) return [];
    const issues: { targetId: string; label: string }[] = [];

    if (merchant.trim().length < 2) {
      issues.push({
        targetId: 'editor-merchant',
        label: 'Shop or utility name',
      });
    }

    if (!purchaseDate || !dateConfirmed) {
      issues.push({
        targetId: 'editor-date',
        label: !purchaseDate ? 'Purchase date' : 'Confirm date (defaulted to today)',
      });
    }

    draftItems.forEach((row, idx) => {
      const lineNum = Number(row.lineTotalStr);
      const hasMissingPrice =
        row.lineTotalStr.trim() === '' || !Number.isFinite(lineNum) || lineNum <= 0;
      if (row.cleanName.trim().length === 0) {
        issues.push({
          targetId: `item-name-${row.id}`,
          label: `Line ${idx + 1} item name`,
        });
      } else if (hasMissingPrice) {
        issues.push({
          targetId: `item-total-${row.id}`,
          label: `Price for "${row.cleanName.trim()}"`,
        });
      }
    });

    if (totalStr.trim() === '' || mathCheck.receiptTotalFils <= 0) {
      issues.push({
        targetId: 'editor-total',
        label: 'Receipt Total (AED)',
      });
    } else if (mathCheck.hasMismatch) {
      issues.push({
        targetId: 'editor-mismatch-banner',
        label: `Line-item mismatch (${formatFilsAsAED(Math.abs(mathCheck.differenceFils))})`,
      });
    }

    if (paymentMethod === 'unknown') {
      issues.push({
        targetId: 'editor-payment-section',
        label: 'Payment method (Card, Cash, or Split)',
      });
    } else if (
      paymentMethod === 'split' &&
      (splitCashFils < 0 || splitCardFils < 0 || splitMismatchFils !== 0)
    ) {
      issues.push({
        targetId: 'editor-split-cash',
        label: 'Cash + Card split amounts',
      });
    }

    return issues;
  }, [
    isScannedDraft,
    merchant,
    purchaseDate,
    dateConfirmed,
    draftItems,
    totalStr,
    mathCheck,
    paymentMethod,
    splitCashFils,
    splitCardFils,
    splitMismatchFils,
  ]);

  const jumpToField = (targetId: string) => {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLButtonElement
      ) {
        el.focus({ preventScroll: true });
      } else {
        const focusable = el.querySelector<HTMLElement>('button, input, select');
        focusable?.focus({ preventScroll: true });
      }
    }, 220);
  };

  const handleAutoSetTotal = () => {
    const newTotal = fromFils(mathCheck.expectedTotalFils);
    setTotalStr(newTotal.toFixed(2));
    if (paymentMethod === 'cash') {
      setCashAmountStr(newTotal.toFixed(2));
      setCardAmountStr('0.00');
    } else if (paymentMethod === 'card') {
      setCardAmountStr(newTotal.toFixed(2));
      setCashAmountStr('0.00');
    } else if (paymentMethod === 'split') {
      const cashFils = Math.max(0, splitCashFils);
      const remCardFils = Math.max(0, mathCheck.expectedTotalFils - cashFils);
      setCardAmountStr(fromFils(remCardFils).toFixed(2));
    }
  };

  const handleApply5PctVat = () => {
    if (taxInclusive) {
      const baseFils =
        mathCheck.receiptTotalFils > 0
          ? mathCheck.receiptTotalFils
          : mathCheck.lineItemsSumFils;
      const includedVatFils = Math.round((baseFils * 5) / 105);
      setTaxStr(fromFils(includedVatFils).toFixed(2));
      return;
    }

    const vatFils = Math.round(mathCheck.lineItemsSumFils * 0.05);
    setTaxStr(fromFils(vatFils).toFixed(2));
    if (mode === 'create' || mathCheck.receiptTotalFils === 0) {
      const nextTot = fromFils(mathCheck.lineItemsSumFils + vatFils);
      setTotalStr(nextTot.toFixed(2));
    }
  };

  const handleSelectPaymentMethod = (nextMethod: PaymentMethod) => {
    setPaymentMethod(nextMethod);
    const totalFormatted = fromFils(mathCheck.receiptTotalFils).toFixed(2);
    if (nextMethod === 'cash') {
      setCashAmountStr(totalFormatted);
      setCardAmountStr('0.00');
    } else if (nextMethod === 'card') {
      setCashAmountStr('0.00');
      setCardAmountStr(totalFormatted);
    } else if (nextMethod === 'split') {
      if (splitCashFils <= 0 && splitCardFils <= 0) {
        setCashAmountStr('0.00');
        setCardAmountStr(totalFormatted);
      }
    }
  };

  const handleSplitCashChange = (value: string) => {
    setCashAmountStr(value);
    const num = Number(value);
    if (value.trim() !== '' && Number.isFinite(num) && num >= 0 && mathCheck.receiptTotalFils > 0) {
      const cashFils = toFils(num);
      const remCardFils = Math.max(0, mathCheck.receiptTotalFils - cashFils);
      setCardAmountStr(fromFils(remCardFils).toFixed(2));
    }
  };

  const handleSplitCardChange = (value: string) => {
    setCardAmountStr(value);
    const num = Number(value);
    if (value.trim() !== '' && Number.isFinite(num) && num >= 0 && mathCheck.receiptTotalFils > 0) {
      const cardFils = toFils(num);
      const remCashFils = Math.max(0, mathCheck.receiptTotalFils - cardFils);
      setCashAmountStr(fromFils(remCashFils).toFixed(2));
    }
  };

  const handleFillRemainingCard = () => {
    const cashFils = Math.max(0, splitCashFils);
    const remCardFils = Math.max(0, mathCheck.receiptTotalFils - cashFils);
    setCardAmountStr(fromFils(remCardFils).toFixed(2));
  };

  const handleFillRemainingCash = () => {
    const cardFils = Math.max(0, splitCardFils);
    const remCashFils = Math.max(0, mathCheck.receiptTotalFils - cardFils);
    setCashAmountStr(fromFils(remCashFils).toFixed(2));
  };

  const handleAddLineItem = () => {
    setDraftItems((prev) => [...prev, makeEmptyDraftRow(prev.length)]);
  };

  const handleDeleteLineItem = (row: DraftLineItem) => {
    if (draftItems.length <= 1) return;
    if (row.isExisting) {
      setDeletedItemIds((prev) => [...prev, row.id]);
    }
    setDraftItems((prev) => prev.filter((item) => item.id !== row.id));
  };

  const updateRow = (
    rowId: string,
    updater: (row: DraftLineItem) => DraftLineItem
  ) => {
    setDraftItems((prev) => prev.map((r) => (r.id === rowId ? updater(r) : r)));
  };

  const handleCleanNameChange = (rowId: string, value: string) => {
    const matched = findMatchingItemAlias(value, itemAliases);
    updateRow(rowId, (row) => {
      const next: DraftLineItem = {
        ...row,
        cleanName: value,
      };
      if (!row.manualCategoryOverride && matched) {
        next.category = matched.category;
        next.subType = matched.subType;
        next.learnedFromAlias = matched.displayName;
      } else if (!matched && !row.manualCategoryOverride) {
        next.learnedFromAlias = undefined;
      }
      return next;
    });
  };

  const handleQtyOrPriceChange = (
    rowId: string,
    field: 'quantityStr' | 'unitPriceStr',
    value: string
  ) => {
    updateRow(rowId, (row) => {
      const next = { ...row, [field]: value };
      const qty = Number(field === 'quantityStr' ? value : row.quantityStr);
      const price = Number(field === 'unitPriceStr' ? value : row.unitPriceStr);
      if (Number.isFinite(qty) && qty > 0 && Number.isFinite(price) && price >= 0) {
        const lineFils = Math.round(qty * toFils(price));
        next.lineTotalStr = fromFils(lineFils).toFixed(2);
      }
      return next;
    });
  };

  const handleLineTotalManualChange = (rowId: string, value: string) => {
    updateRow(rowId, (row) => ({
      ...row,
      lineTotalStr: value,
    }));
  };

  const handleCategoryChange = (rowId: string, nextCat: CategoryName) => {
    updateRow(rowId, (row) => ({
      ...row,
      category: nextCat,
      subType: CATEGORY_TAXONOMY[nextCat][0],
      manualCategoryOverride: true,
      learnedFromAlias: undefined,
    }));
  };

  const handleSubTypeChange = (rowId: string, nextSub: SubTypeName) => {
    updateRow(rowId, (row) => ({
      ...row,
      subType: nextSub,
      manualCategoryOverride: true,
      learnedFromAlias: undefined,
    }));
  };

  const handleUndoCategoryChange = (rowId: string) => {
    updateRow(rowId, (row) => ({
      ...row,
      category: row.initialCategory,
      subType: row.initialSubType,
      learnedFromAlias: row.initialLearnedFromAlias,
      manualCategoryOverride: mode === 'edit',
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const afterSave = submitIntentRef.current;
    const scanAnother = afterSave === 'scan-another';
    submitIntentRef.current = 'ledger';

    setTouchedSubmit(true);
    setSubmitError(null);

    if (merchant.trim().length < 2 || !purchaseDate) return;

    if (paymentMethod === 'unknown') {
      setSubmitError('Please choose whether this bill was paid by Card, Cash, or Split.');
      return;
    }

    const hasInvalidRow = draftItems.some((row) => {
      const qty = Number(row.quantityStr);
      const price = row.unitPriceStr.trim() === '' ? 0 : Number(row.unitPriceStr);
      const tot = Number(row.lineTotalStr);
      return (
        row.cleanName.trim().length === 0 ||
        !Number.isFinite(qty) ||
        qty <= 0 ||
        !Number.isFinite(price) ||
        price < 0 ||
        row.lineTotalStr.trim() === '' ||
        !Number.isFinite(tot) ||
        tot < 0
      );
    });
    if (hasInvalidRow) return;

    if (paymentMethod === 'split') {
      if (splitCashFils < 0 || splitCardFils < 0 || splitMismatchFils !== 0) {
        setSubmitError(
          `Cash and Card amounts must add up to ${formatFilsAsAED(mathCheck.receiptTotalFils)}.`
        );
        return;
      }
    }

    const receiptId =
      mode === 'edit' && initialReceipt
        ? initialReceipt.id
        : initialReceipt?.id || `rec-${Date.now().toString(36)}`;

    const totalAed = fromFils(mathCheck.receiptTotalFils);
    const subtotalAed = fromFils(mathCheck.lineItemsSumFils);
    const taxAed = fromFils(mathCheck.taxFils);

    const paymentBreakdown =
      paymentMethod === 'cash'
        ? { cashAmount: totalAed, cardAmount: 0 }
        : paymentMethod === 'card'
          ? { cashAmount: 0, cardAmount: totalAed }
          : {
              cashAmount: fromFils(splitCashFils),
              cardAmount: fromFils(splitCardFils),
            };

    const receipt: Receipt = {
      id: receiptId,
      merchant: merchant.trim(),
      purchaseDate:
        mode === 'edit' &&
        initialReceipt &&
        toDateInputValue(initialReceipt.purchaseDate) === purchaseDate
          ? initialReceipt.purchaseDate
          : `${purchaseDate}T12:00:00`,
      currency: 'AED',
      paymentMethod,
      paymentBreakdown,
      subtotal: subtotalAed,
      tax: taxAed,
      taxInclusive,
      total: totalAed,
      notes: notes.trim(),
      ...(initialReceipt?.imageUrl ? { imageUrl: initialReceipt.imageUrl } : {}),
      ...(initialReceipt?.imagePath ? { imagePath: initialReceipt.imagePath } : {}),
    };

    const items: LineItem[] = draftItems.map((row) => {
      const qty = Number(row.quantityStr);
      const lineTot = roundCurrency(Number(row.lineTotalStr));
      const unitNum =
        row.unitPriceStr.trim() === ''
          ? qty > 0
            ? roundCurrency(lineTot / qty)
            : lineTot
          : roundCurrency(Number(row.unitPriceStr));

      return {
        id: row.id,
        receiptId,
        rawName: row.rawName.trim() || row.cleanName.trim().toUpperCase(),
        cleanName: row.cleanName.trim(),
        quantity: qty,
        unitPrice: unitNum,
        lineTotal: lineTot,
        category: row.category,
        subType: row.subType,
      };
    });

    try {
      await onSave(
        {
          receipt,
          isNewReceipt: mode === 'create',
          items,
          existingItemIds,
          deletedItemIds,
        },
        { afterSave, scanAnother }
      );
    } catch (err) {
      setSubmitError(formatFirestoreSyncError(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!initialReceipt || !onDelete) return;
    try {
      await onDelete(
        initialReceipt.id,
        initialItems.map((i) => i.id)
      );
    } catch (err) {
      setSubmitError(formatFirestoreSyncError(err));
      setShowDeleteConfirm(false);
    }
  };

  const headingTitle =
    mode === 'edit'
      ? 'Edit Household Bill'
      : draftSource === 'ai-scan'
        ? 'Review Scanned Bill'
        : 'Enter a Bill Manually';

  const headingSubtitle =
    mode === 'edit'
      ? 'Update any shop details, payment split, or individual item line.'
      : draftSource === 'ai-scan'
        ? 'Check the extracted details against your receipt photo below, then tap Save Changes to add it to your ledger.'
        : 'Add items line by line. Known items will auto-fill their Category and Type.';

  return (
    <section aria-labelledby="bill-editor-heading" className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={batchContext ? batchContext.onBackToQueue : onCancel}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 py-2 text-base font-medium text-[#1C201E] hover:bg-[#EFEBE2] rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            <span>
              {batchContext
                ? 'Back to Batch Queue'
                : mode === 'edit'
                  ? 'Back to Ledger'
                  : 'Back to Scan Bill'}
            </span>
          </button>

          {batchContext && (
            <div
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#ECF5F0] border border-[#B7DBC8] text-[#165339] text-sm font-semibold"
            >
              <span>
                Bill {batchContext.currentNumber} of {batchContext.totalCount}
              </span>
              {batchContext.pendingCount > 0 && (
                <span className="text-xs font-medium text-[#1E6B4B]">
                  · {batchContext.pendingCount} reading
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {batchContext?.onSkipToNext && batchContext.readyAfterCurrent > 0 && (
            <button
              type="button"
              disabled={busy || retryingScan}
              onClick={batchContext.onSkipToNext}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50"
            >
              <span>Skip to Next</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {canRetryStrongerModel && onRetryStrongerModel && (
            <button
              type="button"
              disabled={busy || retryingScan}
              onClick={() => void onRetryStrongerModel()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50"
            >
              {retryingScan ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#1E6B4B]" aria-hidden="true" />
              )}
              <span>
                {retryingScan ? 'Re-reading...' : 'Retry with stronger model'}
              </span>
            </button>
          )}

          {mode === 'edit' && onDelete && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowDeleteConfirm(true)}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#FECDCA] bg-[#FEF3F2] text-base font-semibold text-[#B42318] hover:bg-[#FEE4E2] transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>Delete Bill</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Receipt Photo Card (Attach / Replace on All Bills) */}
      <div
        aria-label="Receipt photo viewer"
        className="bg-white border border-[#E5E0D8] rounded-xl overflow-hidden"
      >
        <input
          ref={photoInputRef}
          type="file"
          accept={RECEIPT_FILE_ACCEPT}
          onChange={handlePhotoFileChange}
          className="sr-only"
          aria-label="Choose receipt photo"
        />

        <div className="px-4 sm:px-6 py-3 bg-[#FAF8F4] border-b border-[#ECE7DF] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ImageIcon className="w-5 h-5 text-[#1E6B4B] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-base font-semibold text-[#1C201E]">Receipt Photo</p>
                {convertingPhoto && (
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1E6B4B]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Preparing photo...</span>
                  </span>
                )}
                {!convertingPhoto && uploadingPhoto && (
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1E6B4B]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Saving photo to cloud...</span>
                  </span>
                )}
                {!convertingPhoto && !uploadingPhoto && receiptImageUrl && receiptImageStoredInCloud && (
                  <span className="text-xs font-medium text-[#165339]">Saved to cloud</span>
                )}
              </div>
              {!receiptImageUrl && !uploadingPhoto && !convertingPhoto && (
                <p className="text-sm text-[#525853]">
                  Optional · JPEG, PNG, WEBP, HEIC/HEIF, or TIFF up to 8 MB
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onAttachOrReplacePhoto && (
              <button
                type="button"
                disabled={busy || uploadingPhoto || convertingPhoto}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-sm font-semibold text-[#165339] hover:bg-[#DDF0E6] transition-colors disabled:opacity-50"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>{receiptImageUrl ? 'Replace Photo' : 'Attach Photo'}</span>
              </button>
            )}

            {storageFallbackNotice && onRetryPhotoUpload && !uploadingPhoto && (
              <button
                type="button"
                onClick={onRetryPhotoUpload}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg border border-[#D4AA63] bg-white text-sm font-semibold text-[#784005] hover:bg-[#FFFDF8] transition-colors"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Retry Upload</span>
              </button>
            )}

            {receiptImageUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setPhotoZoomOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
                >
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                  <span>Zoom</span>
                </button>

                <button
                  type="button"
                  aria-expanded={photoExpanded}
                  onClick={() => setPhotoExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
                >
                  {photoExpanded ? (
                    <>
                      <ChevronUp className="w-4 h-4" aria-hidden="true" />
                      <span>Hide Photo</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      <span>Show Photo</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        {storageFallbackNotice && (
          <div
            role="status"
            aria-live="polite"
            className="px-4 sm:px-6 py-3 bg-[#FEF6E7] border-b border-[#E7C996] text-sm font-medium text-[#784005] flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{storageFallbackNotice}</span>
          </div>
        )}

        {photoValidationError && (
          <div
            role="alert"
            className="px-4 sm:px-6 py-3 bg-[#FEF3F2] border-b border-[#FECDCA] text-sm font-medium text-[#912018]"
          >
            {photoValidationError}
          </div>
        )}

        {receiptImageUrl && photoExpanded && (
          <div className="p-4 bg-[#F6F3EC] flex items-center justify-center">
            <img
              src={receiptImageUrl}
              alt={`Uploaded receipt for ${merchant || 'household bill'}`}
              referrerPolicy="no-referrer"
              className="max-h-80 w-auto max-w-full object-contain rounded-lg border border-[#E5E0D8] bg-white"
            />
          </div>
        )}
      </div>

      {retryScanError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-base text-[#912018] flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{retryScanError}</span>
        </div>
      )}

      {isScannedDraft && (
        <div
          role="status"
          aria-live="polite"
          className={
            reviewIssues.length === 0
              ? 'flex items-start gap-3 p-4 rounded-xl bg-[#ECF5F0] border border-[#B7DBC8] text-[#165339]'
              : 'p-4 rounded-xl bg-[#FEF6E7] border border-[#E7C996] text-[#784005] space-y-3'
          }
        >
          {reviewIssues.length === 0 ? (
            <>
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#1E6B4B]" aria-hidden="true" />
              <div>
                <p className="text-base font-semibold">Looks ready to save</p>
                <p className="text-sm sm:text-base text-[#1E6B4B]">
                  Merchant, date, payment method, and VAT-inclusive total all match.
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-base font-semibold">
                    Please check {reviewIssues.length}{' '}
                    {reviewIssues.length === 1 ? 'item' : 'items'}
                  </p>
                  <p className="text-sm text-[#6A3B08]">
                    Tap any item below to jump straight to it.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {reviewIssues.map((issue) => (
                  <button
                    key={issue.targetId}
                    type="button"
                    onClick={() => jumpToField(issue.targetId)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-[#E2BA78] text-sm sm:text-base font-medium text-[#784005] hover:bg-[#FFFDF8] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#784005]"
                  >
                    <span>{issue.label}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-8 space-y-7"
      >
        <div>
          <h1
            id="bill-editor-heading"
            className="font-display text-2xl sm:text-3xl font-semibold text-[#1C201E]"
          >
            {headingTitle}
          </h1>
          <p className="text-base text-[#525853] mt-1">{headingSubtitle}</p>
        </div>

        {/* Bill Header Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="editor-merchant"
              className="block text-base font-medium text-[#1C201E] mb-1.5"
            >
              Shop or Utility Name
            </label>
            <input
              id="editor-merchant"
              type="text"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              placeholder="e.g. Carrefour Market"
              aria-invalid={Boolean(merchantError)}
              className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-lg text-base text-[#1C201E] placeholder:text-[#767B75] focus:border-[#1E6B4B] focus:outline-none focus:ring-2 focus:ring-[#1E6B4B]/20 ${
                isScannedDraft && merchant.trim().length < 2
                  ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                  : 'border border-[#CFC8BC] bg-white'
              }`}
            />
            {merchantError && (
              <p role="alert" className="mt-1.5 text-sm font-medium text-[#B42318]">
                {merchantError}
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="editor-date"
                className="text-base font-medium text-[#1C201E]"
              >
                Purchase Date
              </label>
              {isScannedDraft && !dateConfirmed && purchaseDate && (
                <button
                  type="button"
                  onClick={() => setDateConfirmed(true)}
                  className="text-sm font-semibold text-[#8A4B04] hover:underline"
                >
                  Confirm today&apos;s date
                </button>
              )}
            </div>
            <input
              id="editor-date"
              type="date"
              value={purchaseDate}
              onChange={(e) => {
                setPurchaseDate(e.target.value);
                setDateConfirmed(true);
              }}
              aria-invalid={Boolean(dateError)}
              className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-lg text-base text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none focus:ring-2 focus:ring-[#1E6B4B]/20 ${
                isScannedDraft && (!purchaseDate || !dateConfirmed)
                  ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                  : 'border border-[#CFC8BC] bg-white'
              }`}
            />
            {isScannedDraft && !dateConfirmed && purchaseDate && (
              <p className="mt-1.5 text-sm text-[#784005]">
                Date wasn&apos;t clear on the photo, so it defaulted to today.
              </p>
            )}
            {dateError && (
              <p role="alert" className="mt-1.5 text-sm font-medium text-[#B42318]">
                {dateError}
              </p>
            )}
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="editor-notes"
              className="block text-base font-medium text-[#1C201E] mb-1.5"
            >
              Notes (Optional)
            </label>
            <input
              id="editor-notes"
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Paid leftover wallet cash first, rest on card"
              className="w-full min-h-[48px] px-3.5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base text-[#1C201E] placeholder:text-[#767B75] focus:border-[#1E6B4B] focus:outline-none focus:ring-2 focus:ring-[#1E6B4B]/20"
            />
          </div>
        </div>

        {/* Line Items Section */}
        <div className="pt-5 border-t border-[#ECE7DF] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[#1C201E]">
                Line Items ({draftItems.length})
              </h2>
              <p className="text-sm text-[#525853]">
                Line total updates automatically from Qty × Unit Price, or you can type an override.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddLineItem}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>+ Add Line Item</span>
            </button>
          </div>

          <div className="space-y-4">
            {draftItems.map((row, idx) => {
              const subTypes = CATEGORY_TAXONOMY[row.category];
              const rowErr = itemErrors[idx];
              const hasRawDifferent =
                row.rawName.trim().length > 0 &&
                row.rawName.trim().toLowerCase() !== row.cleanName.trim().toLowerCase();
              const lineTotalNum = Number(row.lineTotalStr);
              const isPriceHighlighted =
                isScannedDraft &&
                (row.lineTotalStr.trim() === '' ||
                  !Number.isFinite(lineTotalNum) ||
                  lineTotalNum <= 0);
              const categoryChangedByUser =
                row.category !== row.initialCategory ||
                row.subType !== row.initialSubType;

              return (
                <div
                  key={row.id}
                  className={`p-4 sm:p-5 rounded-xl space-y-4 ${
                    isPriceHighlighted
                      ? 'bg-[#FFFDF7] border-2 border-[#E2BA78]'
                      : 'bg-[#FAF8F4] border border-[#E5E0D8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-[#525853]">
                      Line {idx + 1}
                    </span>

                    {draftItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteLineItem(row)}
                        aria-label={`Delete line item ${idx + 1}`}
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-[#B42318] hover:bg-[#FEE4E2] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`item-name-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Item Name
                      </label>
                      <input
                        id={`item-name-${row.id}`}
                        type="text"
                        maxLength={120}
                        value={row.cleanName}
                        onChange={(e) => handleCleanNameChange(row.id, e.target.value)}
                        placeholder="e.g. Fresh Milk 2L"
                        className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-base text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none ${
                          isScannedDraft && row.cleanName.trim().length === 0
                            ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                            : 'border border-[#CFC8BC] bg-white'
                        }`}
                      />
                      {hasRawDifferent && (
                        <p className="mt-1.5 text-sm text-[#525853] flex flex-wrap items-center gap-1.5">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-[#EFEBE2] border border-[#DFD9CE] text-xs font-semibold text-[#525853]">
                            From receipt
                          </span>
                          <span className="font-mono text-xs sm:text-sm text-[#525853] break-all">
                            {row.rawName}
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`item-qty-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Qty
                      </label>
                      <input
                        id={`item-qty-${row.id}`}
                        type="number"
                        min="0.01"
                        step="any"
                        value={row.quantityStr}
                        onChange={(e) =>
                          handleQtyOrPriceChange(row.id, 'quantityStr', e.target.value)
                        }
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`item-price-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Unit (AED)
                      </label>
                      <input
                        id={`item-price-${row.id}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.unitPriceStr}
                        onChange={(e) =>
                          handleQtyOrPriceChange(row.id, 'unitPriceStr', e.target.value)
                        }
                        placeholder="Enter price"
                        className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-base tabular-money text-[#1C201E] placeholder:text-[#8A6D3B] focus:border-[#1E6B4B] focus:outline-none ${
                          isPriceHighlighted && row.unitPriceStr.trim() === ''
                            ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                            : 'border border-[#CFC8BC] bg-white'
                        }`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`item-total-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Line Total
                      </label>
                      <input
                        id={`item-total-${row.id}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.lineTotalStr}
                        onChange={(e) => handleLineTotalManualChange(row.id, e.target.value)}
                        placeholder="Enter price"
                        className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-base font-semibold tabular-money text-[#1C201E] placeholder:text-[#8A6D3B] focus:border-[#1E6B4B] focus:outline-none ${
                          isPriceHighlighted
                            ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                            : 'border border-[#CFC8BC] bg-white'
                        }`}
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`item-cat-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Category
                      </label>
                      <select
                        id={`item-cat-${row.id}`}
                        value={row.category}
                        onChange={(e) =>
                          handleCategoryChange(row.id, e.target.value as CategoryName)
                        }
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                      >
                        {CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`item-sub-${row.id}`}
                        className="block text-sm font-medium text-[#525853] mb-1"
                      >
                        Type
                      </label>
                      <select
                        id={`item-sub-${row.id}`}
                        value={row.subType}
                        onChange={(e) =>
                          handleSubTypeChange(row.id, e.target.value as SubTypeName)
                        }
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                      >
                        {subTypes.map((sub) => (
                          <option key={sub} value={sub}>
                            {sub}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {categoryChangedByUser ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#165339]">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          Will remember &ldquo;{row.cleanName.trim() || 'this item'}&rdquo; as{' '}
                          {row.category} · {row.subType} on save
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUndoCategoryChange(row.id)}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 rounded-lg border border-[#B7DBC8] bg-white text-sm font-semibold text-[#165339] hover:bg-[#ECF5F0] transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Undo</span>
                      </button>
                    </div>
                  ) : (
                    row.learnedFromAlias && (
                      <p className="inline-flex items-center gap-1.5 text-sm font-medium text-[#165339]">
                        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          Learned from past bill ({row.learnedFromAlias} → {row.category} ·{' '}
                          {row.subType})
                        </span>
                      </p>
                    )
                  )}

                  {rowErr && (
                    <p role="alert" className="text-sm font-medium text-[#B42318]">
                      {rowErr}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Tax, Receipt Total & Mismatch Check */}
        <div className="pt-5 border-t border-[#ECE7DF] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label
              htmlFor="editor-tax-inclusive"
              className="inline-flex items-center gap-3 min-h-[44px] cursor-pointer select-none"
            >
              <input
                id="editor-tax-inclusive"
                type="checkbox"
                checked={taxInclusive}
                onChange={(e) => setTaxInclusive(e.target.checked)}
                className="w-5 h-5 rounded border-[#CFC8BC] text-[#1E6B4B] focus:ring-2 focus:ring-[#1E6B4B]/25 accent-[#1E6B4B]"
              />
              <span className="text-base font-medium text-[#1C201E]">
                Prices include VAT
              </span>
            </label>
            <span className="text-sm text-[#525853]">
              {taxInclusive
                ? 'UAE retail prices already include 5% VAT (not added on top).'
                : 'VAT is added on top of line items to reach the total.'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div className="p-4 rounded-lg bg-[#FAF8F4] border border-[#E5E0D8]">
              <span className="block text-sm text-[#525853]">Sum of Line Items</span>
              <span className="tabular-money text-xl font-semibold text-[#1C201E] mt-1 block">
                {formatFilsAsAED(mathCheck.lineItemsSumFils)}
              </span>
              {taxInclusive && mathCheck.taxFils > 0 && (
                <span className="block text-sm text-[#525853] mt-1 tabular-money">
                  Includes VAT: {formatFilsAsAED(mathCheck.taxFils)}
                </span>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="editor-tax"
                  className="text-base font-medium text-[#1C201E]"
                >
                  {taxInclusive ? 'VAT included in bill (for reference)' : 'VAT / Tax (AED)'}
                </label>
                <button
                  type="button"
                  onClick={handleApply5PctVat}
                  className="text-sm font-semibold text-[#1E6B4B] hover:underline whitespace-nowrap shrink-0"
                >
                  {taxInclusive ? 'Calc 5% included' : 'Set 5% VAT'}
                </button>
              </div>
              <input
                id="editor-tax"
                type="number"
                min="0"
                step="0.01"
                value={taxStr}
                onChange={(e) => setTaxStr(e.target.value)}
                className="w-full min-h-[48px] px-3.5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="editor-total"
                className="block text-base font-medium text-[#1C201E] mb-1.5"
              >
                Receipt Total (AED)
              </label>
              <input
                id="editor-total"
                type="number"
                min="0"
                step="0.01"
                value={totalStr}
                onChange={(e) => setTotalStr(e.target.value)}
                placeholder="Enter price"
                className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-lg text-lg font-semibold tabular-money text-[#1C201E] placeholder:text-[#8A6D3B] placeholder:font-normal focus:border-[#1E6B4B] focus:outline-none ${
                  isScannedDraft &&
                  (totalStr.trim() === '' || mathCheck.receiptTotalFils <= 0)
                    ? 'border-2 border-[#D99B38] bg-[#FFFDF7]'
                    : 'border border-[#CFC8BC] bg-white'
                }`}
              />
            </div>
          </div>

          {mathCheck.hasMismatch && (
            <div
              id="editor-mismatch-banner"
              role="status"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#FEF6E7] border border-[#E7C996] text-[#784005]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-base">
                  {taxInclusive ? 'Line items equal ' : 'Line items + VAT equal '}
                  <strong className="tabular-money">
                    {formatFilsAsAED(mathCheck.expectedTotalFils)}
                  </strong>
                  , which differs from your Receipt Total by{' '}
                  <strong className="tabular-money">
                    {formatFilsAsAED(Math.abs(mathCheck.differenceFils))}
                  </strong>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={handleAutoSetTotal}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#D4AA63] text-base font-semibold text-[#784005] hover:bg-[#FFFDF8] transition-colors whitespace-nowrap shrink-0"
              >
                Auto-set Total
              </button>
            </div>
          )}
        </div>

        {/* Payment Method & Split Breakdown */}
        <fieldset
          id="editor-payment-section"
          className="pt-5 border-t border-[#ECE7DF] space-y-3"
        >
          <legend className="text-base font-semibold text-[#1C201E]">
            Payment Method
          </legend>
          <div
            className={`grid grid-cols-3 gap-2.5 p-1.5 rounded-xl ${
              paymentMethod === 'unknown'
                ? 'bg-[#FFFDF7] border-2 border-[#D99B38]'
                : 'bg-[#F3EFE7] border border-[#E5E0D8]'
            }`}
          >
            {(['card', 'cash', 'split'] as PaymentMethod[]).map((m) => {
              const active = paymentMethod === m;
              const label =
                m === 'card' ? 'Card' : m === 'cash' ? 'Cash' : 'Split';
              const Icon =
                m === 'card' ? CreditCard : m === 'cash' ? Banknote : Split;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleSelectPaymentMethod(m)}
                  aria-pressed={active}
                  className={`min-h-[56px] px-3 py-2.5 rounded-lg text-base font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                    active
                      ? 'bg-[#ECF5F0] text-[#165339] border-2 border-[#1E6B4B] shadow-xs'
                      : 'bg-white text-[#1C201E] border border-[#DED8CE] hover:bg-[#FAF8F4]'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {paymentMethodError && (
            <p role="alert" className="text-sm font-medium text-[#B42318]">
              {paymentMethodError}
            </p>
          )}

          {paymentMethod === 'split' && (
            <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#E5E0D8] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="editor-split-cash"
                      className="text-base font-medium text-[#1C201E]"
                    >
                      Cash Amount (AED)
                    </label>
                    <button
                      type="button"
                      onClick={handleFillRemainingCash}
                      className="text-sm font-semibold text-[#1E6B4B] hover:underline whitespace-nowrap shrink-0"
                    >
                      Fill remainder
                    </button>
                  </div>
                  <input
                    id="editor-split-cash"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashAmountStr}
                    onChange={(e) => handleSplitCashChange(e.target.value)}
                    className="w-full min-h-[48px] px-3.5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="editor-split-card"
                      className="text-base font-medium text-[#1C201E]"
                    >
                      Card Amount (AED)
                    </label>
                    <button
                      type="button"
                      onClick={handleFillRemainingCard}
                      className="text-sm font-semibold text-[#1E6B4B] hover:underline whitespace-nowrap shrink-0"
                    >
                      Fill remainder
                    </button>
                  </div>
                  <input
                    id="editor-split-card"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cardAmountStr}
                    onChange={(e) => handleSplitCardChange(e.target.value)}
                    className="w-full min-h-[48px] px-3.5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                  />
                </div>
              </div>

              {splitMismatchFils !== 0 && (
                <p role="alert" className="text-sm font-medium text-[#B42318]">
                  Cash + Card must equal the Receipt Total (
                  <span className="tabular-money">
                    {formatFilsAsAED(mathCheck.receiptTotalFils)}
                  </span>
                  ).{' '}
                  {splitMismatchFils !== null &&
                    `Difference: ${formatFilsAsAED(Math.abs(splitMismatchFils))}.`}
                </p>
              )}
            </div>
          )}
        </fieldset>

        {paymentMethod === 'unknown' && (
          <div
            role="status"
            className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#FEF6E7] border border-[#E7C996] text-base font-medium text-[#784005]"
          >
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>How did you pay for this bill? Tap Card, Cash, or Split above.</span>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-base font-medium text-[#912018]"
          >
            {submitError}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#ECE7DF]">
          <button
            type="button"
            disabled={busy || retryingScan}
            onClick={batchContext ? batchContext.onBackToQueue : onCancel}
            className="min-h-[48px] px-5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50"
          >
            {batchContext ? 'Back to Queue' : 'Cancel'}
          </button>

          {batchContext ? (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {batchContext.readyAfterCurrent > 0 ? (
                <>
                  <button
                    type="submit"
                    disabled={busy || retryingScan}
                    onClick={() => {
                      submitIntentRef.current = 'batch-queue';
                    }}
                    className="min-h-[48px] px-5 py-2.5 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-[#165339] text-base font-semibold hover:bg-[#DDF0E6] transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {busy ? 'Saving...' : 'Save & Back to Queue'}
                  </button>

                  <button
                    type="submit"
                    disabled={busy || retryingScan}
                    onClick={() => {
                      submitIntentRef.current = 'save-next';
                    }}
                    className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <span>{busy ? 'Saving...' : 'Save & Next'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </>
              ) : batchContext.pendingCount > 0 ? (
                <>
                  <button
                    type="submit"
                    disabled={busy || retryingScan}
                    onClick={() => {
                      submitIntentRef.current = 'ledger';
                    }}
                    className="min-h-[48px] px-5 py-2.5 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-[#165339] text-base font-semibold hover:bg-[#DDF0E6] transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {busy ? 'Saving...' : 'Save & View Ledger'}
                  </button>

                  <button
                    type="submit"
                    disabled={busy || retryingScan}
                    onClick={() => {
                      submitIntentRef.current = 'batch-queue';
                    }}
                    className="min-h-[48px] px-6 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {busy ? 'Saving...' : 'Save & Back to Queue'}
                  </button>
                </>
              ) : (
                <button
                  type="submit"
                  disabled={busy || retryingScan}
                  onClick={() => {
                    submitIntentRef.current = 'ledger';
                  }}
                  className="min-h-[48px] px-6 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? 'Saving...' : 'Save & Finish Batch'}
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {mode === 'create' && (
                <button
                  type="submit"
                  disabled={busy || retryingScan}
                  onClick={() => {
                    submitIntentRef.current = 'scan-another';
                  }}
                  className="min-h-[48px] px-5 py-2.5 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-[#165339] text-base font-semibold hover:bg-[#DDF0E6] transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? 'Saving...' : 'Save & Scan Another'}
                </button>
              )}

              <button
                type="submit"
                disabled={busy || retryingScan}
                onClick={() => {
                  submitIntentRef.current = 'ledger';
                }}
                className="min-h-[48px] px-6 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          )}
        </div>
      </form>

      {photoZoomOpen && receiptImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-size receipt photo"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex flex-col p-4 sm:p-6"
        >
          <div className="flex items-center justify-between gap-3 pb-3">
            <span className="text-base font-semibold text-white">
              {merchant || 'Receipt Photo'}
            </span>
            <button
              type="button"
              onClick={() => setPhotoZoomOpen(false)}
              className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-white text-[#1C201E] font-semibold inline-flex items-center gap-1.5"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto">
            <img
              src={receiptImageUrl}
              alt={`Full-size receipt photo for ${merchant || 'household bill'}`}
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain rounded-lg"
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete this bill?"
        description={`This will permanently remove "${merchant || 'this bill'}" and all ${draftItems.length} of its line items from your shared household ledger.`}
        confirmLabel="Delete Bill"
        busy={busy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </section>
  );
};
