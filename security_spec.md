# Simple Seller — Firestore Security Specification (Phase 0 TDD)

## Data Invariants

1. **Strict Per-User Isolation**: Every document lives under `/users/{userId}/...`. Only the authenticated user with verified email (`request.auth.uid == userId && request.auth.token.email_verified == true`) may read or write their own data.
2. **Relational Ownership (Master Gate)**: Subcollections under `/users/{userId}/items/{itemId}/listings/{listingId}` and `/revisions/{revisionId}` verify that the parent item exists and belongs to `request.auth.uid`, and that `itemId` and `ownerId` match the path variables.
3. **Immutable History & Identity**: `ownerId`, `itemId`, and `createdAt` are immutable after creation. `instructionVersions` and `revisions` are append-only (no updates).
4. **No Shadow Fields or Oversized Payloads**: Every `create` checks `hasAll` + `hasOnly`; every `update` uses action-based `affectedKeys().hasOnly(...)` combined with `isValid[Entity](incoming())`. Every string and list has explicit `.size()` bounds.
5. **Terminal Sold State Guard**: Once an item's `status` is `'sold'`, it cannot be silently reverted to `'draft'` or `'listed'` by a stale update; only archiving or updating `updatedAt` is allowed.
6. **Server Timestamps**: `createdAt` and `updatedAt` strictly require `request.time`.

## The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)

1. **Cross-user read**: User B attempts `get /users/userA/items/item1`.
2. **Cross-user list**: User B attempts `list /users/userA/items`.
3. **Unverified email write**: Authenticated user with `email_verified: false` creates `/users/userA/items/item1`.
4. **Identity spoofing**: User A creates `/users/userA/items/item1` with `ownerId: "userB"`.
5. **Shadow field injection**: User A creates `/users/userA/settings/profile` with extra field `isAdmin: true`.
6. **ID poisoning**: User A creates `/users/userA/items/../../../etc/passwd` or 200-char ID.
7. **Value poisoning on update**: User A updates item `title` to a boolean or 500-char string.
8. **Array overflow**: User A creates item with `photos` array of 25 elements (> 12 max).
9. **Client timestamp forgery**: User A creates item with `createdAt` set to a client-chosen past timestamp instead of `request.time`.
10. **Immutable history tamper**: User A attempts to update `/users/userA/items/item1/revisions/rev1`.
11. **Orphaned listing creation**: User A creates `/users/userA/items/nonexistent/listings/ebay` when parent item does not exist.
12. **Terminal state regression**: User A updates an item with `existing().status == 'sold'` back to `status: 'listed'`.
