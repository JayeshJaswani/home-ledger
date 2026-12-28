export type PaymentMethod = 'cash' | 'card' | 'split' | 'unknown';

export type CategoryName = 'Groceries' | 'Household' | 'Utilities' | 'Personal';

export type SubTypeName =
  | 'Dairy'
  | 'Plant Protein'
  | 'Produce'
  | 'Sauces & Condiments'
  | 'Grains & Bakery'
  | 'Beverages'
  | 'Pantry'
  | 'Cleaning'
  | 'Paper & Supplies'
  | 'Kitchen'
  | 'Electricity & Water'
  | 'Internet & Phone'
  | 'Health'
  | 'Toiletries';

export const CATEGORY_TAXONOMY: Record<CategoryName, SubTypeName[]> = {
  Groceries: [
    'Dairy',
    'Plant Protein',
    'Produce',
    'Sauces & Condiments',
    'Grains & Bakery',
    'Beverages',
    'Pantry',
  ],
  Household: ['Cleaning', 'Paper & Supplies', 'Kitchen'],
  Utilities: ['Electricity & Water', 'Internet & Phone'],
  Personal: ['Health', 'Toiletries'],
};

export interface PaymentBreakdown {
  cashAmount: number;
  cardAmount: number;
}

export interface Receipt {
  id: string;
  merchant: string;
  purchaseDate: string; // ISO string
  currency: 'AED';
  paymentMethod: PaymentMethod;
  paymentBreakdown: PaymentBreakdown;
  subtotal: number;
  tax: number;
  taxInclusive?: boolean;
  total: number;
  notes: string;
  imageUrl?: string;
  imagePath?: string;
  createdByUid?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LineItem {
  id: string;
  receiptId: string;
  rawName: string;
  cleanName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  category: CategoryName;
  subType: SubTypeName;
  createdByUid?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type BudgetPeriodType = 'monthly' | 'weekly';
export type RolloverMode = 'full' | 'capped' | 'none';

export interface BudgetPeriod {
  id: string;
  periodType: BudgetPeriodType;
  periodKey: string; // e.g., "2026-12" or "2026-W52"
  budgetAmount: number;
  rolloverEnabled: boolean;
  rolloverMode: RolloverMode;
  rolloverCapAmount: number;
  deficitRolloverEnabled: boolean;
  carriedInAmount: number;
  carriedInSourceKey?: string;
  carriedOutAmount: number;
  createdByUid?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ItemAlias {
  id: string;
  normalizedName: string;
  displayName: string;
  category: CategoryName;
  subType: SubTypeName;
  createdByUid?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ParsedReceiptLineItem {
  rawName: string;
  cleanName: string;
  quantity: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
  suggestedCategory: CategoryName | null;
  suggestedSubType: SubTypeName | null;
}

export interface ParsedReceiptResponse {
  merchant: string | null;
  purchaseDate: string | null;
  currency: string;
  paymentMethod: PaymentMethod;
  paymentBreakdown: {
    cashAmount: number | null;
    cardAmount: number | null;
  };
  subtotal: number | null;
  tax: number | null;
  taxInclusive?: boolean;
  total: number | null;
  lineItems: ParsedReceiptLineItem[];
  modelUsed?: string;
}

export type PrimaryTab = 'scan' | 'ledger' | 'budgets';

export interface LedgerFilterState {
  periodKey: string;
  paymentMethod: 'all' | PaymentMethod;
  category: 'all' | CategoryName;
  searchQuery: string;
}
