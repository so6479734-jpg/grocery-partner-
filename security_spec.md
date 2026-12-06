# Grocery Customer & Partner — Firestore Security Specification

## 1. Data Invariants
1. **Master Deny-All Gate**: Any collection not explicitly matched is denied for all reads and writes.
2. **Three-Role Access Control (Customer, Partner, Admin)**:
   - **Global Admin** (`so6479734@gmail.com` / `rohitfire90@gmail.com` with `email_verified == true`, or active `role in ['owner', 'admin']` in `/admins/{uid}`): Full oversight across all shops, categories, products, customers, orders, and global settings.
   - **Shop Partner** (verified Firebase user registered as `ownerUid` of `/shops/{shopId}` or active `role in ['partner', 'manager']` in `/admins/{uid}` bound to `shopId`): Restricted strictly to their own `shopId` for orders, products, categories, and shop availability. Cannot read or modify another shop's orders or products.
   - **Customer** (`email_verified == true`): Can browse active shops & available catalog, create orders strictly for themselves (`customerId == request.auth.uid`), read/cancel only their own pending/new orders, and manage only their own `/customers/{uid}` profile.
3. **No Privilege Escalation**: Non-admin users cannot create or elevate records in `/admins/{uid}` or set `role: "owner"` / `role: "admin"`.
4. **Customer PII Isolation**: Customer phone numbers, emails, and delivery addresses in `/customers/{customerId}` can only be read by the owning customer (`uid == request.auth.uid`) or Global Admin; orders can only be read by the owning customer, the order's shop partner (`shopOwnerUid == request.auth.uid` or `shopId == partnerShopId`), or Global Admin.
5. **Immutable Ownership, Shop Binding & Timestamps**: `customerId`, `shopId`, `shopOwnerUid`, `orderNumber`, and `createdAt` are immutable after order creation, and `createdAt`/`updatedAt` must match `request.time`.
6. **Duplicate Order Prevention**: When `idempotencyKey` is supplied on an order, creation requires an atomic `existsAfter` / `getAfter` match on immutable `/orderIdempotency/{idempotencyKey}` (`allow update, delete: if false`).
7. **Subcollection Master Gate**: `/orders/{orderId}/items/{itemId}` inherits access strictly from the parent `/orders/{orderId}` document.
8. **Strict Schema & Bounds**: All strings have explicit `.size()` bounds, all IDs match `^[a-zA-Z0-9_-]+$`, and inline `items` arrays are capped at `<= 50` entries.

## 2. "Dirty Dozen+" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Order Read**: Unauthenticated client attempts `getDoc(/orders/ord_1)`.
2. **Unverified Email Admin Spoof**: Signed-in user with `email_verified: false` attempts admin write on `/products/prod_1`.
3. **Self-Admin Escalation**: Regular customer writes `{ uid: auth.uid, role: "owner", active: true }` to `/admins/{auth.uid}`.
4. **Shadow Field Injection on Product**: Client attempts to add undeclared `{ isFeaturedSecret: true }` field to `/products/prod_1`.
5. **ID Poisoning**: Client writes document with 200-character ID or invalid symbols.
6. **Cross-Customer Order Read**: Customer B attempts `getDoc` or `list` on Customer A's `/orders/ord_a`.
7. **Cross-Customer PII Scrape**: Customer B attempts `list` on `/customers` without `uid == request.auth.uid`.
8. **Customer Force-Accepting Own Order**: Customer updates `/orders/ord_1` changing `status` from `"new"` to `"accepted"` or modifying `totalAmount`.
9. **Customer Modifying Terminal Order**: Customer updates `/orders/ord_1` after `status == "completed"`.
10. **Customer Forging Order Owner**: Customer creates `/orders/ord_1` with `customerId: "victim_uid"`.
11. **Timestamp Forgery**: Client creates `/orders/ord_1` with backdated `createdAt` not equal to `request.time`.
12. **Unbounded Array / Negative Price**: Client submits `/orders/ord_1` with `items.size() > 50` or `totalAmount: -50`.
13. **Cross-Shop Partner Order Access**: Partner B (`shop_b`) attempts `getDoc` or `list` on Partner A's order (`shop_a`).
14. **Cross-Shop Product Hijack**: Partner B (`shop_b`) attempts to update or delete Partner A's product (`shop_a`).
15. **Duplicate Order Replay**: Customer replays `/orders/ord_dup` reusing an already-consumed `/orderIdempotency/{key}`.
16. **Customer Product Price/Stock Tampering**: Customer attempts `updateDoc(/products/prod_1, { price: 1, stock: 999 })`.
17. **Customer Market Price Tampering**: Customer attempts `create` or `update` on `/market_prices/prod_1`.
18. **Cross-Shop Market Price Hijack**: Partner B (`shop_b`) attempts `update` or `delete` on Partner A's `/market_prices/prod_a` (`shop_a`).

