import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BudgetPeriod,
  CategoryName,
  ItemAlias,
  LineItem,
  Receipt,
  SubTypeName,
} from '../types/ledger';
import {
  normalizeItemName,
  roundCurrency,
  toAliasDocId,
} from '../utils/ledgerCalculations';
import { db, handleFirestoreError, OperationType } from './firebase';

function timestampToIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return undefined;
}

export async function ensureAccountLedger(
  uid: string,
  displayName: string | null
): Promise<void> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (!userSnap.exists()) {
    const firstName = displayName?.trim().split(/\s+/)[0];
    const ledgerName = firstName ? `${firstName}'s Family Ledger` : 'Family Household Ledger';
    try {
      await setDoc(userRef, {
        ledgerName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  }
}

export async function clearAllLedgerData(uid: string): Promise<void> {
  const subcols = ['receipts', 'lineItems', 'budgetPeriods', 'itemAliases'] as const;
  for (const colName of subcols) {
    const colPath = `users/${uid}/${colName}`;
    while (true) {
      let snap;
      try {
        snap = await getDocs(query(collection(db, 'users', uid, colName), limit(400)));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, colPath);
      }

      if (!snap || snap.empty) break;

      const delBatch = writeBatch(db);
      for (const d of snap.docs) {
        delBatch.delete(d.ref);
      }
      try {
        await delBatch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, colPath);
      }

      if (snap.docs.length < 400) break;
    }
  }

  const metaPath = `users/${uid}/meta/ledgerState`;
  const metaRef = doc(db, 'users', uid, 'meta', 'ledgerState');
  try {
    const metaSnap = await getDoc(metaRef);
    if (metaSnap.exists()) {
      await updateDoc(metaRef, {
        seeded: false,
        seededByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(metaRef, {
        seeded: false,
        seededByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, metaPath);
  }
}

export async function createMonthlyBudgetPeriod(
  uid: string,
  bp: BudgetPeriod
): Promise<void> {
  const ref = doc(db, 'users', uid, 'budgetPeriods', bp.id);
  const path = `users/${uid}/budgetPeriods/${bp.id}`;
  try {
    await setDoc(ref, {
      periodType: bp.periodType,
      periodKey: bp.periodKey,
      budgetAmount: roundCurrency(bp.budgetAmount),
      rolloverEnabled: bp.rolloverEnabled,
      rolloverMode: bp.rolloverMode,
      rolloverCapAmount: roundCurrency(bp.rolloverCapAmount),
      deficitRolloverEnabled: bp.deficitRolloverEnabled,
      carriedInAmount: roundCurrency(bp.carriedInAmount),
      carriedOutAmount: roundCurrency(bp.carriedOutAmount),
      createdByUid: uid,
      updatedByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface AccountLedgerSnapshot {
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  itemAliases: ItemAlias[];
}

export function subscribeToAccountLedger(
  uid: string,
  onUpdate: (partial: Partial<AccountLedgerSnapshot>) => void,
  onError: (err: Error) => void
): () => void {
  const unsubscribes: (() => void)[] = [];

  const handleErr = (err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  // 1. Receipts
  unsubscribes.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'receipts'), limit(250)),
      (snap) => {
        const list: Receipt[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const pb = d.paymentBreakdown ?? {};
          return {
            id: docSnap.id,
            merchant: String(d.merchant ?? ''),
            purchaseDate: String(d.purchaseDate ?? ''),
            currency: 'AED',
            paymentMethod: d.paymentMethod ?? 'unknown',
            paymentBreakdown: {
              cashAmount: Number(pb.cashAmount ?? 0),
              cardAmount: Number(pb.cardAmount ?? 0),
            },
            subtotal: Number(d.subtotal ?? 0),
            tax: Number(d.tax ?? 0),
            taxInclusive: typeof d.taxInclusive === 'boolean' ? d.taxInclusive : undefined,
            total: Number(d.total ?? 0),
            notes: String(d.notes ?? ''),
            imageUrl: typeof d.imageUrl === 'string' && d.imageUrl.startsWith('https://') ? d.imageUrl : undefined,
            imagePath: typeof d.imagePath === 'string' && d.imagePath.length > 0 ? d.imagePath : undefined,
            createdByUid: d.createdByUid ? String(d.createdByUid) : undefined,
            updatedByUid: d.updatedByUid ? String(d.updatedByUid) : undefined,
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        onUpdate({ receipts: list });
      },
      (err) => handleErr(err, OperationType.LIST, `users/${uid}/receipts`)
    )
  );

  // 2. Line Items
  unsubscribes.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'lineItems'), limit(1000)),
      (snap) => {
        const list: LineItem[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            receiptId: String(d.receiptId ?? ''),
            rawName: String(d.rawName ?? ''),
            cleanName: String(d.cleanName ?? ''),
            quantity: Number(d.quantity ?? 1),
            unitPrice: Number(d.unitPrice ?? 0),
            lineTotal: Number(d.lineTotal ?? 0),
            category: d.category as CategoryName,
            subType: d.subType as SubTypeName,
            createdByUid: d.createdByUid ? String(d.createdByUid) : undefined,
            updatedByUid: d.updatedByUid ? String(d.updatedByUid) : undefined,
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        onUpdate({ lineItems: list });
      },
      (err) => handleErr(err, OperationType.LIST, `users/${uid}/lineItems`)
    )
  );

  // 3. Budget Periods
  unsubscribes.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'budgetPeriods'), limit(100)),
      (snap) => {
        const list: BudgetPeriod[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            periodType: d.periodType,
            periodKey: String(d.periodKey ?? ''),
            budgetAmount: Number(d.budgetAmount ?? 0),
            rolloverEnabled: Boolean(d.rolloverEnabled),
            rolloverMode: d.rolloverMode ?? 'full',
            rolloverCapAmount: Number(d.rolloverCapAmount ?? 0),
            deficitRolloverEnabled: Boolean(d.deficitRolloverEnabled),
            carriedInAmount: Number(d.carriedInAmount ?? 0),
            carriedOutAmount: Number(d.carriedOutAmount ?? 0),
            createdByUid: d.createdByUid ? String(d.createdByUid) : undefined,
            updatedByUid: d.updatedByUid ? String(d.updatedByUid) : undefined,
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        onUpdate({ budgetPeriods: list });
      },
      (err) => handleErr(err, OperationType.LIST, `users/${uid}/budgetPeriods`)
    )
  );

  // 4. Item Aliases
  unsubscribes.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'itemAliases'), limit(350)),
      (snap) => {
        const list: ItemAlias[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            normalizedName: String(d.normalizedName ?? ''),
            displayName: String(d.displayName ?? ''),
            category: d.category as CategoryName,
            subType: d.subType as SubTypeName,
            createdByUid: d.createdByUid ? String(d.createdByUid) : undefined,
            updatedByUid: d.updatedByUid ? String(d.updatedByUid) : undefined,
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        onUpdate({ itemAliases: list });
      },
      (err) => handleErr(err, OperationType.LIST, `users/${uid}/itemAliases`)
    )
  );

  return () => {
    for (const unsub of unsubscribes) {
      unsub();
    }
  };
}

export async function saveReceiptWithItems(params: {
  uid: string;
  receipt: Receipt;
  isNewReceipt: boolean;
  items: LineItem[];
  existingItemIds: Set<string>;
  deletedItemIds: string[];
  existingAliases: ItemAlias[];
}): Promise<void> {
  const {
    uid,
    receipt,
    isNewReceipt,
    items,
    existingItemIds,
    deletedItemIds,
    existingAliases,
  } = params;

  const batch = writeBatch(db);
  const receiptRef = doc(db, 'users', uid, 'receipts', receipt.id);

  const imageFields: Record<string, string> = {};
  if (
    typeof receipt.imageUrl === 'string' &&
    receipt.imageUrl.startsWith('https://') &&
    receipt.imageUrl.length >= 8
  ) {
    imageFields.imageUrl = receipt.imageUrl.slice(0, 2048);
  }
  if (typeof receipt.imagePath === 'string' && receipt.imagePath.trim().length > 0) {
    imageFields.imagePath = receipt.imagePath.trim().slice(0, 300);
  }

  if (isNewReceipt) {
    batch.set(receiptRef, {
      merchant: receipt.merchant.slice(0, 120),
      purchaseDate: receipt.purchaseDate.slice(0, 40),
      currency: 'AED',
      paymentMethod: receipt.paymentMethod,
      paymentBreakdown: {
        cashAmount: roundCurrency(receipt.paymentBreakdown.cashAmount),
        cardAmount: roundCurrency(receipt.paymentBreakdown.cardAmount),
      },
      subtotal: roundCurrency(receipt.subtotal),
      tax: roundCurrency(receipt.tax),
      taxInclusive: typeof receipt.taxInclusive === 'boolean' ? receipt.taxInclusive : true,
      total: roundCurrency(receipt.total),
      notes: receipt.notes.slice(0, 300),
      ...imageFields,
      createdByUid: uid,
      updatedByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(receiptRef, {
      merchant: receipt.merchant.slice(0, 120),
      purchaseDate: receipt.purchaseDate.slice(0, 40),
      paymentMethod: receipt.paymentMethod,
      paymentBreakdown: {
        cashAmount: roundCurrency(receipt.paymentBreakdown.cashAmount),
        cardAmount: roundCurrency(receipt.paymentBreakdown.cardAmount),
      },
      subtotal: roundCurrency(receipt.subtotal),
      tax: roundCurrency(receipt.tax),
      taxInclusive: typeof receipt.taxInclusive === 'boolean' ? receipt.taxInclusive : true,
      total: roundCurrency(receipt.total),
      notes: receipt.notes.slice(0, 300),
      ...imageFields,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  }

  for (const delId of deletedItemIds) {
    batch.delete(doc(db, 'users', uid, 'lineItems', delId));
  }

  const aliasMap = new Map(existingAliases.map((a) => [a.normalizedName, a]));
  const aliasByIdMap = new Map(existingAliases.map((a) => [a.id, a]));
  const queuedAliases = new Set<string>();

  for (const item of items) {
    const itemRef = doc(db, 'users', uid, 'lineItems', item.id);
    if (existingItemIds.has(item.id)) {
      batch.update(itemRef, {
        rawName: item.rawName.slice(0, 120),
        cleanName: item.cleanName.slice(0, 120),
        quantity: item.quantity,
        unitPrice: roundCurrency(item.unitPrice),
        lineTotal: roundCurrency(item.lineTotal),
        category: item.category,
        subType: item.subType,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(itemRef, {
        receiptId: receipt.id,
        rawName: item.rawName.slice(0, 120),
        cleanName: item.cleanName.slice(0, 120),
        quantity: item.quantity,
        unitPrice: roundCurrency(item.unitPrice),
        lineTotal: roundCurrency(item.lineTotal),
        category: item.category,
        subType: item.subType,
        createdByUid: uid,
        updatedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const norm = normalizeItemName(item.cleanName);
    const aliasId = toAliasDocId(norm);
    if (norm.length >= 2 && !queuedAliases.has(aliasId)) {
      queuedAliases.add(aliasId);
      const existingAlias = aliasMap.get(norm) ?? aliasByIdMap.get(aliasId);
      if (!existingAlias) {
        batch.set(doc(db, 'users', uid, 'itemAliases', aliasId), {
          normalizedName: norm.slice(0, 120),
          displayName: item.cleanName.trim().slice(0, 120),
          category: item.category,
          subType: item.subType,
          createdByUid: uid,
          updatedByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (
        existingAlias.category !== item.category ||
        existingAlias.subType !== item.subType ||
        existingAlias.displayName !== item.cleanName.trim()
      ) {
        batch.update(doc(db, 'users', uid, 'itemAliases', existingAlias.id), {
          displayName: item.cleanName.trim().slice(0, 120),
          category: item.category,
          subType: item.subType,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/receipts/${receipt.id}`);
  }
}

export async function deleteReceiptWithItems(
  uid: string,
  receiptId: string,
  itemIds: string[]
): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', uid, 'receipts', receiptId));
  for (const itemId of itemIds) {
    batch.delete(doc(db, 'users', uid, 'lineItems', itemId));
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/receipts/${receiptId}`);
  }
}

export async function updateBudgetPeriodRecord(
  uid: string,
  bp: BudgetPeriod
): Promise<void> {
  const ref = doc(db, 'users', uid, 'budgetPeriods', bp.id);
  try {
    await updateDoc(ref, {
      budgetAmount: roundCurrency(bp.budgetAmount),
      rolloverEnabled: bp.rolloverEnabled,
      rolloverMode: bp.rolloverMode,
      rolloverCapAmount: roundCurrency(bp.rolloverCapAmount),
      deficitRolloverEnabled: bp.deficitRolloverEnabled,
      carriedInAmount: roundCurrency(bp.carriedInAmount),
      carriedOutAmount: roundCurrency(bp.carriedOutAmount),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/budgetPeriods/${bp.id}`);
  }
}
