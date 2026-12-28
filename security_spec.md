# Firestore Security Specification — Home Ledger (Single Family Account)

## 1. Data Invariants
1. Every document at `/users/{uid}` and its subcollections (`meta`, `receipts`, `lineItems`, `budgetPeriods`, `itemAliases`) is strictly accessible ONLY to the verified signed-in owner (`request.auth != null && request.auth.token.email_verified == true && request.auth.uid == uid`).
2. Every create operation stamps `createdByUid == request.auth.uid`, `updatedByUid == request.auth.uid`, `createdAt == request.time`, and `updatedAt == request.time`.
3. Every update operation preserves immutable `createdByUid` and `createdAt`, sets `updatedByUid == request.auth.uid` and `updatedAt == request.time`, and explicitly allowlists modified fields via `affectedKeys().hasOnly(...)`.
4. All string, number, enum, and document ID constraints are enforced on every create and update.
