import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  Home,
  LogOut,
  Package,
  Shield,
  ShoppingBag,
  Store,
  User,
  Users,
  X,
} from 'lucide-react';
import { AdminControlView } from './components/AdminControlView';
import { AuthPortal } from './components/AuthPortal';
import { CustomerStorefront } from './components/CustomerStorefront';
import { CustomersView } from './components/CustomersView';
import { DashboardHome } from './components/DashboardHome';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrdersView } from './components/OrdersView';
import { ProductsView } from './components/ProductsView';
import { ProfileView } from './components/ProfileView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { authApi } from './lib/api';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  registerPushNotifications,
  signInWithGoogleWorkspace,
  signOutFirebase,
  testConnection,
  toDateSafe,
} from './lib/firebase';
import { formatRupees } from './lib/currency';
import { triggerLocalOrderNotification } from './lib/soundAlert';
import type {
  AdminAccount,
  AdminNotification,
  BlacklistedShop,
  Category,
  Customer,
  MarketPrice,
  NavTab,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  Shop,
  StoreSettings,
} from './types';

type WorkspaceMode = 'store' | 'partner';

function getInitialWorkspace(): { mode: WorkspaceMode; authMode: 'login' | 'admin_login' } {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    if (path.includes('admin') || hash.includes('admin') || search.includes('mode=admin')) {
      return { mode: 'partner', authMode: 'admin_login' };
    }
    if (path.includes('partner') || hash.includes('partner') || search.includes('mode=partner')) {
      return { mode: 'partner', authMode: 'login' };
    }
  }
  return { mode: 'store', authMode: 'login' };
}

function GroceryPartnerWorkspace() {
  const initialWorkspace = useMemo(() => getInitialWorkspace(), []);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(initialWorkspace.mode);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'admin_login'>(
    initialWorkspace.authMode
  );

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [account, setAccount] = useState<AdminAccount | null>(null);
  const [adminKeyVerified, setAdminKeyVerified] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('home');

  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAdminStatus, setFirebaseAdminStatus] = useState<
    'idle' | 'checking' | 'authorized' | 'unauthorized'
  >('idle');
  const [isGlobalAdmin, setIsGlobalAdmin] = useState(false);
  const [hasPartnerAdminRecord, setHasPartnerAdminRecord] = useState(false);
  const [partnerShopId, setPartnerShopId] = useState<string>('main');
  const [needsShopRegistration, setNeedsShopRegistration] = useState(false);
  const [shopVerifyNonce, setShopVerifyNonce] = useState(0);

  const [firebaseConnError, setFirebaseConnError] = useState<string | null>(null);
  const [firestoreAccessError, setFirestoreAccessError] = useState<string | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [marketPrices, setMarketPrices] = useState<Record<string, MarketPrice>>({});
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [blacklistedShops, setBlacklistedShops] = useState<BlacklistedShop[]>([]);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  const [liveAlertBanner, setLiveAlertBanner] = useState<{
    orderId?: string;
    orderNumber: string;
    customerName: string;
    totalAmount: number;
  } | null>(null);

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const initialOrdersLoadedRef = useRef(false);
  const orderSoundEnabledRef = useRef(true);

  // Startup Firestore connectivity test
  useEffect(() => {
    testConnection().then((res) => {
      if (!res.connected && res.error) {
        setFirebaseConnError(res.error);
      }
    });
  }, []);

  // Track Firebase Auth readiness
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseAuthReady(true);
      if (!user) {
        setFirebaseAdminStatus('idle');
        setIsGlobalAdmin(false);
        setHasPartnerAdminRecord(false);
        setNeedsShopRegistration(false);
      } else {
        setFirestoreAccessError(null);
      }
    });
    return () => unsub();
  }, []);

  // Verify 3-role RBAC via Firebase Auth + /admins/{uid} + /shops/{shopId} before enabling Partner/Admin Firestore listeners
  useEffect(() => {
    if (workspaceMode !== 'partner' || !firebaseAuthReady || !account) return;
    if (!firebaseUser) {
      setFirebaseAdminStatus('idle');
      setIsGlobalAdmin(false);
      setHasPartnerAdminRecord(false);
      setNeedsShopRegistration(false);
      return;
    }

    let cancelled = false;
    setFirebaseAdminStatus('checking');

    (async () => {
      if (!firebaseUser.emailVerified) {
        if (!cancelled) {
          setIsGlobalAdmin(false);
          setHasPartnerAdminRecord(false);
          setNeedsShopRegistration(false);
          setFirebaseAdminStatus('unauthorized');
          setFirestoreAccessError(
            'Access Denied: Your Firebase account email is not verified. Only verified Partner or Admin accounts can access the Partner Portal.'
          );
          await signOutFirebase().catch(() => {});
        }
        return;
      }

      const normalizedEmail = (firebaseUser.email || '').trim().toLowerCase();
      if (normalizedEmail === 'so6479734@gmail.com' || normalizedEmail === 'rohitfire90@gmail.com') {
        const adminRef = doc(db, 'admins', firebaseUser.uid);
        const safeUserIdBase = (account.userId || firebaseUser.uid || 'owner')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 40);
        const safeUserId = safeUserIdBase.length >= 3 ? safeUserIdBase : `owner_${safeUserIdBase}`.slice(0, 40);
        const safeFullName = (account.fullName || 'Store Owner').trim().slice(0, 100);
        const safeStoreName =
          account.storeName && !/platform owner|all shops|global admin/i.test(account.storeName)
            ? account.storeName
            : 'FRESH KIRANA Store';
        const safeMobile = (account.mobile || '').trim().length >= 7 ? account.mobile.trim().slice(0, 25) : '0000000000';
        const existingAdminSnap = await getDoc(adminRef).catch(() => null);
        if (existingAdminSnap && existingAdminSnap.exists()) {
          const prev = existingAdminSnap.data();
          const prevStoreName =
            typeof prev.storeName === 'string' && !/platform owner|all shops|global admin/i.test(prev.storeName)
              ? prev.storeName
              : '';
          await updateDoc(adminRef, {
            fullName: safeFullName.length >= 2 ? safeFullName : String(prev.fullName || 'Store Owner'),
            email: firebaseUser.email || String(prev.email || ''),
            mobile: safeMobile || String(prev.mobile || '0000000000'),
            storeName: safeStoreName || prevStoreName || 'FRESH KIRANA Store',
            shopId: account.shopId || String(prev.shopId || 'main'),
            role: 'owner',
            active: true,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } else {
          await setDoc(adminRef, {
            uid: firebaseUser.uid,
            userId: safeUserId,
            fullName: safeFullName.length >= 2 ? safeFullName : 'Store Owner',
            email: firebaseUser.email,
            mobile: safeMobile,
            storeName: safeStoreName,
            shopId: account.shopId || 'main',
            role: 'owner',
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }

        if (!cancelled) {
          setIsGlobalAdmin(true);
          setHasPartnerAdminRecord(true);
          setPartnerShopId(account.shopId || 'main');
          setNeedsShopRegistration(false);
          setFirebaseAdminStatus('authorized');
          setFirestoreAccessError(null);
        }
        return;
      }

      try {
        const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
        const adminData = adminSnap.exists() ? adminSnap.data() : null;

        if (
          adminData &&
          adminData.active === true &&
          (adminData.role === 'owner' || adminData.role === 'admin')
        ) {
          if (!cancelled) {
            setIsGlobalAdmin(true);
            setHasPartnerAdminRecord(true);
            setPartnerShopId(String(adminData.shopId || account.shopId || 'main'));
            setNeedsShopRegistration(false);
            setFirebaseAdminStatus('authorized');
            setFirestoreAccessError(null);
          }
          return;
        }

        if (
          adminData &&
          adminData.active === true &&
          (adminData.role === 'partner' || adminData.role === 'manager') &&
          typeof adminData.shopId === 'string' &&
          adminData.shopId.trim().length >= 2
        ) {
          const targetShopId = adminData.shopId.trim();
          const [blSnap, shopSnap] = await Promise.all([
            getDoc(doc(db, 'blacklisted_shops', targetShopId)).catch(() => null),
            getDoc(doc(db, 'shops', targetShopId)).catch(() => null),
          ]);
          const isBlacklisted =
            Boolean(blSnap?.exists() && blSnap.data().active === true) ||
            Boolean(shopSnap?.exists() && shopSnap.data().isBlacklisted === true);

          if (isBlacklisted) {
            if (!cancelled) {
              setIsGlobalAdmin(false);
              setHasPartnerAdminRecord(false);
              setNeedsShopRegistration(false);
              setFirebaseAdminStatus('unauthorized');
              setFirestoreAccessError(
                `Access Denied: Shop ID "${targetShopId}" has been blacklisted by Admin.`
              );
              await signOutFirebase().catch(() => {});
            }
            return;
          }

          if (!cancelled) {
            setIsGlobalAdmin(false);
            setHasPartnerAdminRecord(true);
            setPartnerShopId(targetShopId);
            setNeedsShopRegistration(false);
            setFirebaseAdminStatus('authorized');
            setFirestoreAccessError(null);
          }
          return;
        }

        // Check if verified user owns an active non-blacklisted shop in /shops
        const ownedShopsSnap = await getDocs(
          query(collection(db, 'shops'), where('ownerUid', '==', firebaseUser.uid))
        );
        const ownedBlacklistChecks = await Promise.all(
          ownedShopsSnap.docs.map(async (d) => {
            const bl = await getDoc(doc(db, 'blacklisted_shops', d.id)).catch(() => null);
            return {
              doc: d,
              isBlacklisted:
                Boolean(d.data().isBlacklisted === true) ||
                Boolean(bl?.exists() && bl.data().active === true),
            };
          })
        );
        const activeOwnedEntry = ownedBlacklistChecks.find(
          (entry) => !entry.isBlacklisted
        );
        if (activeOwnedEntry) {
          if (!cancelled) {
            setIsGlobalAdmin(false);
            setHasPartnerAdminRecord(false);
            setPartnerShopId(activeOwnedEntry.doc.id);
            setNeedsShopRegistration(false);
            setFirebaseAdminStatus('authorized');
            setFirestoreAccessError(null);
          }
          return;
        }

        if (ownedBlacklistChecks.some((entry) => entry.isBlacklisted)) {
          if (!cancelled) {
            setIsGlobalAdmin(false);
            setHasPartnerAdminRecord(false);
            setNeedsShopRegistration(false);
            setFirebaseAdminStatus('unauthorized');
            setFirestoreAccessError(
              'Access Denied: Your shop ID has been blacklisted by Admin.'
            );
            await signOutFirebase().catch(() => {});
          }
          return;
        }

        // Allow newly registered SQLite partner with dedicated non-blacklisted shopId (!== 'main') to register their shop in ProfileView
        if (account.role === 'partner' && account.shopId && account.shopId !== 'main') {
          const [targetShopSnap, targetBlSnap] = await Promise.all([
            getDoc(doc(db, 'shops', account.shopId)).catch(() => null),
            getDoc(doc(db, 'blacklisted_shops', account.shopId)).catch(() => null),
          ]);
          if (targetBlSnap?.exists() && targetBlSnap.data().active === true) {
            if (!cancelled) {
              setIsGlobalAdmin(false);
              setHasPartnerAdminRecord(false);
              setNeedsShopRegistration(false);
              setFirebaseAdminStatus('unauthorized');
              setFirestoreAccessError(
                `Access Denied: Shop ID "${account.shopId}" has been blacklisted by Admin.`
              );
              await signOutFirebase().catch(() => {});
            }
            return;
          }
          if (!targetShopSnap || !targetShopSnap.exists()) {
            if (!cancelled) {
              setIsGlobalAdmin(false);
              setHasPartnerAdminRecord(false);
              setPartnerShopId(account.shopId);
              setNeedsShopRegistration(true);
              setFirebaseAdminStatus('idle');
              setFirestoreAccessError(null);
            }
            return;
          }
        }

        if (!cancelled) {
          setIsGlobalAdmin(false);
          setHasPartnerAdminRecord(false);
          setNeedsShopRegistration(false);
          setFirebaseAdminStatus('unauthorized');
          setFirestoreAccessError(
            'Access Denied: This Firebase account does not have Partner or Admin permissions. Customers cannot access the Partner Dashboard.'
          );
          await signOutFirebase().catch(() => {});
        }
      } catch {
        if (!cancelled) {
          setIsGlobalAdmin(false);
          setHasPartnerAdminRecord(false);
          setNeedsShopRegistration(false);
          setFirebaseAdminStatus('unauthorized');
          setFirestoreAccessError(
            'Access Denied: Unable to verify Partner/Admin permissions for this account.'
          );
          await signOutFirebase().catch(() => {});
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workspaceMode, firebaseAuthReady, firebaseUser, account, shopVerifyNonce]);

  // Attach real-time Firestore listeners ONLY when authenticated with verified Admin/Partner Firebase Auth & OTP session
  useEffect(() => {
    if (
      workspaceMode !== 'partner' ||
      !account ||
      !firebaseAuthReady ||
      !firebaseUser ||
      firebaseAdminStatus !== 'authorized'
    ) {
      setOrders([]);
      setProducts([]);
      setMarketPrices({});
      setCategories([]);
      setCustomers([]);
      setShops([]);
      setBlacklistedShops([]);
      setNotifications([]);
      setStoreSettings(null);
      initialOrdersLoadedRef.current = false;
      seenOrderIdsRef.current.clear();
      return;
    }

    setLoadingData(true);

    const ordersQuery = isGlobalAdmin
      ? collection(db, 'orders')
      : hasPartnerAdminRecord
        ? query(collection(db, 'orders'), where('shopId', '==', partnerShopId))
        : query(collection(db, 'orders'), where('shopOwnerUid', '==', firebaseUser.uid));

    const unsubOrders = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const VALID_STATUSES = new Set<OrderStatus>([
          'new',
          'pending',
          'accepted',
          'preparing',
          'ready_for_delivery',
          'out_for_delivery',
          'delivered',
          'completed',
          'rejected',
          'cancelled',
        ]);

        const nextOrders: Order[] = snapshot.docs
          .filter((d) => {
            if (isGlobalAdmin) return true;
            const orderShop = d.data().shopId;
            return !orderShop || orderShop === partnerShopId;
          })
          .map((d) => {
            const data = d.data();
            const customerObj =
              data.customer && typeof data.customer === 'object'
                ? (data.customer as Record<string, unknown>)
                : undefined;
            const rawItems = Array.isArray(data.items)
              ? data.items
              : Array.isArray(data.products)
                ? data.products
                : [];
            const parsedItems: OrderItem[] = rawItems.map((it: Record<string, unknown>) => ({
              productId: String(it.productId || it.id || ''),
              productName: String(it.productName || it.name || it.title || 'Grocery Item'),
              productImage:
                typeof it.productImage === 'string'
                  ? it.productImage
                  : typeof it.image === 'string'
                    ? it.image
                    : typeof it.imageUrl === 'string'
                      ? it.imageUrl
                      : undefined,
              quantity: Number(it.quantity ?? it.qty ?? 1),
              price: Number(it.price ?? it.unitPrice ?? 0),
            }));

            const rawStatus = String(data.status || 'new')
              .trim()
              .toLowerCase()
              .replace(/\s+/g, '_') as OrderStatus;
            const normalizedStatus: OrderStatus = VALID_STATUSES.has(rawStatus)
              ? rawStatus
              : 'pending';

            const computedTotalFromItems = parsedItems.reduce(
              (sum, it) => sum + it.quantity * it.price,
              0
            );
            const rawTotal = data.totalAmount ?? data.totalPrice ?? data.total;
            const totalAmount =
              rawTotal !== undefined ? Number(rawTotal) || 0 : computedTotalFromItems;

            const createdAt = toDateSafe(
              data.createdAt ?? data.timestamp ?? data.created_at ?? data.orderDate
            );
            const updatedAt = toDateSafe(
              data.updatedAt ?? data.updated_at ?? data.createdAt ?? data.timestamp
            );

            return {
              id: d.id,
              orderNumber: String(data.orderNumber || d.id),
              shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
              shopName: typeof data.shopName === 'string' ? data.shopName : undefined,
              shopOwnerUid:
                typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
              idempotencyKey:
                typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined,
              customerId: String(data.customerId || customerObj?.uid || ''),
              customerName: String(
                data.customerName || data.name || customerObj?.name || 'Customer'
              ),
              customerPhone: String(
                data.customerPhone || data.phone || data.mobile || customerObj?.phone || ''
              ),
              deliveryAddress: String(
                data.deliveryAddress || data.address || customerObj?.address || ''
              ),
              deliveryFee:
                data.deliveryFee !== undefined ? Number(data.deliveryFee) || 0 : undefined,
              totalAmount,
              paymentMethod: String(data.paymentMethod || 'Cash on Delivery'),
              paymentStatus: data.paymentStatus,
              stockDeducted: Boolean(data.stockDeducted),
              status: normalizedStatus,
              itemCount: Number(data.itemCount ?? (parsedItems.length || 1)),
              items: parsedItems,
              notes: typeof data.notes === 'string' ? data.notes : undefined,
              rejectionReason:
                typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
              createdAt,
              updatedAt,
            };
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

        if (!initialOrdersLoadedRef.current) {
          for (const o of nextOrders) {
            seenOrderIdsRef.current.add(o.id);
          }
          initialOrdersLoadedRef.current = true;
        } else {
          for (const o of nextOrders) {
            if (!seenOrderIdsRef.current.has(o.id)) {
              seenOrderIdsRef.current.add(o.id);
              if (o.status === 'new' || o.status === 'pending') {
                if (orderSoundEnabledRef.current) {
                  triggerLocalOrderNotification(o.orderNumber, o.customerName, o.totalAmount);
                }
                setLiveAlertBanner({
                  orderId: o.id,
                  orderNumber: o.orderNumber,
                  customerName: o.customerName,
                  totalAmount: o.totalAmount,
                });
              }
            }
          }
        }

        setOrders(nextOrders);
        setLoadingData(false);
      },
      (err) => {
        setLoadingData(false);
        setFirestoreAccessError(err.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'orders');
        } catch {
          // Handled in UI banner cleanly
        }
      }
    );

    const categoriesQuery = isGlobalAdmin
      ? collection(db, 'categories')
      : hasPartnerAdminRecord
        ? query(collection(db, 'categories'), where('shopId', '==', partnerShopId))
        : query(collection(db, 'categories'), where('shopOwnerUid', '==', firebaseUser.uid));

    const unsubCategories = onSnapshot(
      categoriesQuery,
      (snapshot) => {
        setCategories(
          snapshot.docs
            .filter((d) => isGlobalAdmin || !d.data().shopId || d.data().shopId === partnerShopId)
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
                shopOwnerUid:
                  typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
                name: String(data.name || ''),
                slug: String(data.slug || d.id),
                description:
                  typeof data.description === 'string' ? data.description : undefined,
                imageUrl:
                  typeof data.imageUrl === 'string'
                    ? data.imageUrl
                    : typeof data.image === 'string'
                      ? data.image
                      : undefined,
                sortOrder: Number(data.sortOrder ?? 0),
                isActive: Boolean(data.isActive ?? true),
                createdAt: toDateSafe(data.createdAt ?? data.timestamp),
                updatedAt: toDateSafe(data.updatedAt ?? data.createdAt ?? data.timestamp),
              };
            })
            .sort((a, b) => a.sortOrder - b.sortOrder)
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'categories');
        } catch {
          // surfaced cleanly
        }
      }
    );

    const productsQuery = isGlobalAdmin
      ? collection(db, 'products')
      : hasPartnerAdminRecord
        ? query(collection(db, 'products'), where('shopId', '==', partnerShopId))
        : query(collection(db, 'products'), where('shopOwnerUid', '==', firebaseUser.uid));

    const unsubProducts = onSnapshot(
      productsQuery,
      (snapshot) => {
        setProducts(
          snapshot.docs
            .filter((d) => isGlobalAdmin || !d.data().shopId || d.data().shopId === partnerShopId)
            .map((d) => {
              const data = d.data();
              const stockNum = Math.max(
                0,
                Number(data.stock ?? data.quantity ?? data.qty ?? 0) || 0
              );
              const rawAvail = data.isAvailable ?? data.inStock ?? data.available ?? true;
              return {
                id: d.id,
                shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
                shopOwnerUid:
                  typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
                name: String(data.name || data.title || data.productName || ''),
                categoryId: String(data.categoryId || data.category || ''),
                categoryName: String(data.categoryName || data.category || 'Uncategorized'),
                description:
                  typeof data.description === 'string' ? data.description : undefined,
                price: Number(data.price ?? data.salePrice ?? 0) || 0,
                unit: String(data.unit || data.weight || '1 unit'),
                stock: stockNum,
                isAvailable: stockNum > 0 && Boolean(rawAvail),
                imageUrl:
                  typeof data.imageUrl === 'string'
                    ? data.imageUrl
                    : typeof data.image === 'string'
                      ? data.image
                      : typeof data.productImage === 'string'
                        ? data.productImage
                        : undefined,
                sku: typeof data.sku === 'string' ? data.sku : undefined,
                createdAt: toDateSafe(data.createdAt ?? data.timestamp ?? data.created_at),
                updatedAt: toDateSafe(data.updatedAt ?? data.createdAt ?? data.timestamp),
              };
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'products');
        } catch {
          // surfaced cleanly
        }
      }
    );

    const marketPricesQuery = isGlobalAdmin
      ? collection(db, 'market_prices')
      : hasPartnerAdminRecord
        ? query(collection(db, 'market_prices'), where('shopId', '==', partnerShopId))
        : query(collection(db, 'market_prices'), where('shopOwnerUid', '==', firebaseUser.uid));

    const unsubMarketPrices = onSnapshot(
      marketPricesQuery,
      (snapshot) => {
        const nextPrices: Record<string, MarketPrice> = {};
        for (const d of snapshot.docs) {
          const data = d.data();
          if (!isGlobalAdmin && data.shopId && data.shopId !== partnerShopId) continue;
          const productId = String(data.productId || d.id);
          nextPrices[productId] = {
            id: d.id,
            productId,
            shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
            shopOwnerUid:
              typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
            productName: String(data.productName || ''),
            unit: String(data.unit || '1 unit'),
            price: Number(data.price ?? 0) || 0,
            previousPrice:
              data.previousPrice !== undefined ? Number(data.previousPrice) || 0 : undefined,
            currency: String(data.currency || 'INR'),
            isActive: Boolean(data.isActive ?? true),
            updatedBy: String(data.updatedBy || ''),
            createdAt: toDateSafe(data.createdAt),
            updatedAt: toDateSafe(data.updatedAt ?? data.createdAt),
          };
        }
        setMarketPrices(nextPrices);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'market_prices');
        } catch {
          // surfaced cleanly
        }
      }
    );

    const notificationsQuery = isGlobalAdmin
      ? collection(db, 'notifications')
      : hasPartnerAdminRecord
        ? query(collection(db, 'notifications'), where('shopId', '==', partnerShopId))
        : query(collection(db, 'notifications'), where('shopOwnerUid', '==', firebaseUser.uid));

    const unsubNotifications = onSnapshot(
      notificationsQuery,
      (snapshot) => {
        setNotifications(
          snapshot.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
                shopOwnerUid:
                  typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
                orderId: String(data.orderId || ''),
                orderNumber: String(data.orderNumber || ''),
                title: String(data.title || 'New Order'),
                body: String(data.body || ''),
                read: Boolean(data.read),
                createdAt: toDateSafe(data.createdAt),
              };
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        } catch {
          // surfaced cleanly
        }
      }
    );

    const shopsQuery = isGlobalAdmin
      ? collection(db, 'shops')
      : query(collection(db, 'shops'), where('ownerUid', '==', firebaseUser.uid));

    const unsubShops = onSnapshot(
      shopsQuery,
      (snapshot) => {
        setShops(
          snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              shopId: String(data.shopId || d.id),
              ownerUid: String(data.ownerUid || ''),
              storeName: String(data.storeName || 'Kirana Store'),
              area: typeof data.area === 'string' ? data.area : undefined,
              isOpen: Boolean(data.isOpen ?? true),
              acceptingOrders: Boolean(data.acceptingOrders ?? true),
              isActive: Boolean(data.isActive ?? true),
              isBlacklisted: Boolean(data.isBlacklisted ?? false),
              deliveryFee: Number(data.deliveryFee ?? 0) || 0,
              freeDeliveryAbove: Number(data.freeDeliveryAbove ?? 0) || 0,
              minOrderAmount: Number(data.minOrderAmount ?? 0) || 0,
              autoHideOutOfStock: Boolean(data.autoHideOutOfStock ?? true),
              orderSoundEnabled: Boolean(data.orderSoundEnabled ?? true),
              announcement:
                typeof data.announcement === 'string' ? data.announcement : undefined,
              createdAt: toDateSafe(data.createdAt),
              updatedAt: toDateSafe(data.updatedAt),
            };
          })
        );
      },
      () => {}
    );

    const unsubBlacklist = isGlobalAdmin
      ? onSnapshot(
          collection(db, 'blacklisted_shops'),
          (snapshot) => {
            setBlacklistedShops(
              snapshot.docs
                .map((d) => {
                  const data = d.data();
                  return {
                    id: d.id,
                    shopId: String(data.shopId || d.id),
                    reason: typeof data.reason === 'string' ? data.reason : undefined,
                    active: Boolean(data.active ?? true),
                    blacklistedBy: String(data.blacklistedBy || ''),
                    createdAt: toDateSafe(data.createdAt),
                    updatedAt: toDateSafe(data.updatedAt ?? data.createdAt),
                  };
                })
                .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
            );
          },
          () => {}
        )
      : onSnapshot(
          doc(db, 'blacklisted_shops', partnerShopId),
          (snap) => {
            if (snap.exists() && snap.data().active === true) {
              setFirebaseAdminStatus('unauthorized');
              setFirestoreAccessError(
                `Access Denied: Shop ID "${partnerShopId}" has been blacklisted by Admin.`
              );
              signOutFirebase().catch(() => {});
            }
          },
          () => {}
        );

    // Only Global Admin lists global /customers collection (Partners view customers derived from their shop's orders)
    let unsubCustomers = () => {};
    if (isGlobalAdmin) {
      unsubCustomers = onSnapshot(
        collection(db, 'customers'),
        (snapshot) => {
          setCustomers(
            snapshot.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                uid: String(data.uid || d.id),
                name: String(data.name || 'Customer'),
                phone: String(data.phone || ''),
                email: typeof data.email === 'string' ? data.email : undefined,
                address: String(data.address || ''),
                totalOrders: Number(data.totalOrders || 0),
                totalSpent: Number(data.totalSpent || 0),
                createdAt: toDateSafe(data.createdAt),
                updatedAt: toDateSafe(data.updatedAt),
              };
            })
          );
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'customers');
          } catch {
            // surfaced cleanly
          }
        }
      );
    } else {
      setCustomers([]);
    }

    const unsubStoreSettings = onSnapshot(
      doc(db, 'storeSettings', 'main'),
      (snap) => {
        if (!snap.exists()) {
          setStoreSettings(null);
          orderSoundEnabledRef.current = true;
          return;
        }
        const data = snap.data();
        const soundOn = Boolean(data.orderSoundEnabled ?? true);
        orderSoundEnabledRef.current = soundOn;
        setStoreSettings({
          id: snap.id,
          storeName: String(data.storeName || account.storeName || 'FRESH KIRANA Store'),
          storeOpen: Boolean(data.storeOpen ?? true),
          acceptingOrders: Boolean(data.acceptingOrders ?? true),
          deliveryFee: Number(data.deliveryFee ?? 0) || 0,
          freeDeliveryAbove: Number(data.freeDeliveryAbove ?? 0) || 0,
          minOrderAmount: Number(data.minOrderAmount ?? 0) || 0,
          autoHideOutOfStock: Boolean(data.autoHideOutOfStock ?? true),
          orderSoundEnabled: soundOn,
          announcement: typeof data.announcement === 'string' ? data.announcement : '',
          updatedBy: String(data.updatedBy || ''),
          createdAt: toDateSafe(data.createdAt),
          updatedAt: toDateSafe(data.updatedAt),
        });
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, 'storeSettings/main');
        } catch {
          // surfaced cleanly
        }
      }
    );

    return () => {
      unsubOrders();
      unsubCategories();
      unsubProducts();
      unsubMarketPrices();
      unsubNotifications();
      unsubShops();
      unsubBlacklist();
      unsubCustomers();
      unsubStoreSettings();
    };
  }, [
    workspaceMode,
    account,
    firebaseAuthReady,
    firebaseUser,
    firebaseAdminStatus,
    isGlobalAdmin,
    hasPartnerAdminRecord,
    partnerShopId,
  ]);

  // Register foreground FCM notifications once authenticated
  useEffect(() => {
    if (!account || !firebaseUser || firebaseAdminStatus !== 'authorized') return;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      registerPushNotifications((payload) => {
        triggerLocalOrderNotification(payload.orderId || 'NEW', payload.title, 0);
      }).catch(() => {});
    }
  }, [account, firebaseUser, firebaseAdminStatus]);

  // Update order status (Shop Owner exclusively accepts/rejects/fulfills; stock & rates are Admin-only)
  const handleUpdateOrderStatus = useCallback(
    async (orderId: string, status: OrderStatus, reason?: string) => {
      if (isGlobalAdmin) {
        setFirestoreAccessError(
          'Admin oversight mode is view-only. Order requests, acceptance, and fulfillment belong exclusively to the Shop Owner.'
        );
        return;
      }
      if (!firebaseUser || firebaseAdminStatus !== 'authorized') {
        setFirestoreAccessError(
          'Shop Owner Firebase authentication required to update order status.'
        );
        return;
      }
      const path = `orders/${orderId}`;
      const FIRESTORE_STATUS_MAP: Record<OrderStatus, string> = {
        new: 'New',
        pending: 'Pending',
        accepted: 'Accepted',
        preparing: 'Preparing',
        ready_for_delivery: 'Ready for Delivery',
        out_for_delivery: 'Out for Delivery',
        delivered: 'Delivered',
        completed: 'Completed',
        rejected: 'Rejected',
        cancelled: 'Cancelled',
      };

      try {
        await runTransaction(db, async (tx) => {
          const orderRef = doc(db, 'orders', orderId);
          const orderSnap = await tx.get(orderRef);
          if (!orderSnap.exists()) {
            throw new Error('Order not found in Firestore.');
          }

          const payload: Record<string, unknown> = {
            status: FIRESTORE_STATUS_MAP[status] || status,
            updatedAt: serverTimestamp(),
          };
          if (reason) {
            payload.rejectionReason = reason.slice(0, 300);
          }
          tx.update(orderRef, payload);
        });
      } catch (err) {
        setFirestoreAccessError(
          err instanceof Error ? err.message : 'Unable to update order status.'
        );
        try {
          handleFirestoreError(err, OperationType.UPDATE, path);
        } catch {
          // surfaced in banner cleanly
        }
      }
    },
    [firebaseUser, firebaseAdminStatus, isGlobalAdmin]
  );

  const handleConnectFirebase = useCallback(async () => {
    setFirestoreAccessError(null);
    const res = await signInWithGoogleWorkspace();
    if (!res.ok && res.error) {
      setFirestoreAccessError(res.error);
    }
  }, []);

  const handleLogout = useCallback(async () => {
    if (sessionToken) {
      await authApi.logout(sessionToken).catch(() => {});
    }
    await signOutFirebase().catch(() => {});
    setSessionToken(null);
    setAccount(null);
    setAdminKeyVerified(false);
    setActiveTab('home');
  }, [sessionToken]);

  const handleLockAdmin = useCallback(async () => {
    if (sessionToken) {
      await authApi.lockAdmin(sessionToken).catch(() => {});
    }
    setAdminKeyVerified(false);
  }, [sessionToken]);

  const syncedProducts = useMemo(() => {
    return products.map((p) => {
      const mp = marketPrices[p.id];
      if (!mp || !mp.isActive) return p;
      return {
        ...p,
        price: mp.price,
        updatedAt: mp.updatedAt.getTime() > p.updatedAt.getTime() ? mp.updatedAt : p.updatedAt,
      };
    });
  }, [products, marketPrices]);

  const dismissLiveBanner = useCallback(
    (orderId?: string) => {
      setLiveAlertBanner(null);
      if (!orderId || !firebaseUser) return;
      const unread = notifications.filter((n) => !n.read && n.orderId === orderId);
      for (const n of unread) {
        updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {});
      }
    },
    [firebaseUser, notifications]
  );

  const incomingCount = useMemo(
    () => orders.filter((o) => o.status === 'new' || o.status === 'pending').length,
    [orders]
  );

  const currentShop = useMemo(
    () => shops.find((s) => s.shopId === partnerShopId) || null,
    [shops, partnerShopId]
  );

  const displayStoreName = useMemo(() => {
    const rawAccountStore =
      account?.storeName && !/platform owner|all shops|global admin/i.test(account.storeName)
        ? account.storeName
        : '';
    return (
      currentShop?.storeName ||
      rawAccountStore ||
      storeSettings?.storeName ||
      'FRESH KIRANA Store'
    );
  }, [currentShop, account, storeSettings]);

  // Customer Grocery Storefront view
  if (workspaceMode === 'store') {
    return (
      <>
        <CustomerStorefront
          firebaseAuthReady={firebaseAuthReady}
          firebaseUser={firebaseUser}
          onOpenPartnerPortal={(mode) => {
            setAuthInitialMode(mode || 'login');
            setWorkspaceMode('partner');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Partner / Admin Login Gate
  if (!account || !sessionToken) {
    return (
      <>
        <AuthPortal
          initialMode={authInitialMode}
          onOpenCustomerStore={() => setWorkspaceMode('store')}
          onAuthenticated={(token, acc, opts) => {
            setSessionToken(token);
            setAccount(acc);
            setPartnerShopId(acc.shopId || 'main');
            setAdminKeyVerified(Boolean(opts?.adminVerified));
            if (opts?.openAdminTab) {
              setActiveTab('admin');
            }
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'orders', label: 'Orders', icon: ShoppingBag },
    { id: 'products', label: 'Products', icon: Package },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const pageTitles: Record<NavTab, string> = {
    home: 'Dashboard',
    orders: 'Orders',
    products: 'Products',
    customers: 'Customers',
    profile: 'Profile',
    admin: 'Admin Control',
  };

  return (
    <div className="min-h-screen bg-[#F7F9F8] text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0D241C] text-slate-100 border-r border-emerald-950/60 z-30">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-white/10">
          <img
            src="/src/assets/images/grocery_partner_icon_1795618351135.jpg"
            alt="Grocery Partner"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover ring-1 ring-white/20 shrink-0"
          />
          <div className="min-w-0">
            <span className="block text-sm font-bold tracking-tight text-white whitespace-nowrap truncate font-display">
              Grocery Partner
            </span>
            <span className="block text-[11px] text-emerald-200/75 truncate">
              Store Operations
            </span>
          </div>
        </div>

        <nav aria-label="Main Navigation" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-150 min-h-[44px] ${
                  active
                    ? 'bg-emerald-500/20 text-white ring-1 ring-emerald-400/30 shadow-sm'
                    : 'text-emerald-100/75 hover:bg-white/8 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-300' : 'text-emerald-200/70'}`} />
                  <span>{item.label}</span>
                </span>
                {item.id === 'orders' && incomingCount > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-md bg-emerald-500 text-white text-[11px] font-mono font-bold tabular-nums flex items-center justify-center">
                    {incomingCount}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => setWorkspaceMode('store')}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-emerald-100/80 hover:bg-white/8 hover:text-white transition-colors min-h-[44px]"
            >
              <Store className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>Customer Storefront</span>
            </button>
          </div>
        </nav>

        <div className="p-4 border-t border-white/10 bg-black/15 space-y-3">
          <div className="px-1">
            <div className="text-xs font-semibold text-white truncate">{account.fullName}</div>
            <div className="text-[11px] text-emerald-200/75 truncate mt-0.5">
              {displayStoreName} · <span className="font-mono text-emerald-300/90">{partnerShopId}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-red-200 hover:bg-red-500/15 hover:text-white transition-colors min-h-[40px]"
          >
            <LogOut className="w-4 h-4" />
            Secure Logout
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Bar (3-zone contract, <=56px mobile height) */}
        <header className="sticky top-0 z-20 h-14 lg:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/src/assets/images/grocery_partner_icon_1795618351135.jpg"
              alt="Grocery Partner"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-xl object-cover border border-slate-200 lg:hidden shrink-0"
            />
            <h1 className="text-base lg:text-lg font-bold tracking-tight text-slate-900 truncate font-display">
              {pageTitles[activeTab]}
            </h1>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 truncate">
            <span className="font-medium text-slate-700 truncate">{displayStoreName}</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-mono text-slate-500">{partnerShopId}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setWorkspaceMode('store')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors min-h-[40px] whitespace-nowrap"
            >
              <Store className="w-3.5 h-3.5 text-emerald-600" />
              <span>Storefront</span>
            </button>
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors"
              aria-label="Open incoming orders"
            >
              <Bell className="w-4 h-4" />
              {incomingCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-600 text-white text-[10px] font-mono font-bold flex items-center justify-center shadow-sm">
                  {incomingCount}
                </span>
              )}
            </button>
            {(isGlobalAdmin || account.role === 'owner' || account.role === 'admin') && (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'admin' ? 'home' : 'admin')}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap shrink-0 ${
                  activeTab === 'admin'
                    ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 hover:border-slate-300'
                }`}
                aria-label="Open Admin Oversight & Blacklist Center"
              >
                <Shield
                  className={`w-3.5 h-3.5 ${activeTab === 'admin' ? 'text-white' : 'text-emerald-600'}`}
                />
                <span>{adminKeyVerified ? 'Admin' : 'Admin Login'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-7xl w-full mx-auto space-y-5">
          {firebaseConnError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              Firebase connectivity warning: {firebaseConnError}
            </div>
          )}

          {/* Prompt to connect Firebase Auth session if not signed in to Firebase yet */}
          {firebaseAuthReady && !firebaseUser && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-950 leading-relaxed">
                <strong>Connect Firebase Cloud Database:</strong> Sign in with your authorized Google
                account to unlock real-time Firestore order sync, inventory updates, and Firebase
                Storage uploads.
              </div>
              <button
                type="button"
                onClick={handleConnectFirebase}
                className="rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 whitespace-nowrap shrink-0 min-h-[40px]"
              >
                Connect Firebase
              </button>
            </div>
          )}

          {needsShopRegistration && firebaseUser && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-950 leading-relaxed">
                <strong>Register Your Partner Shop:</strong> Your shop{' '}
                <code className="font-mono">{partnerShopId}</code> is not published in Firestore yet.
                Open Profile to register your shop and activate real-time order sync.
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 whitespace-nowrap shrink-0 min-h-[40px]"
              >
                Register Shop in Profile
              </button>
            </div>
          )}

          {firestoreAccessError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              Firestore permission notice: Ensure your signed-in Google account is authorized in{' '}
              <code className="font-mono">/admins</code> or is an active shop owner. (
              {firestoreAccessError})
            </div>
          )}

          {liveAlertBanner && (
            <div className="rounded-2xl border border-green-200 bg-green-50 px-4 py-3 flex items-center justify-between gap-3">
              <div className="text-xs text-green-900">
                <strong>New Order {liveAlertBanner.orderNumber}</strong> from{' '}
                {liveAlertBanner.customerName} ({formatRupees(liveAlertBanner.totalAmount)})
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('orders');
                    dismissLiveBanner(liveAlertBanner.orderId);
                  }}
                  className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
                >
                  Open Order
                </button>
                <button
                  type="button"
                  onClick={() => dismissLiveBanner(liveAlertBanner.orderId)}
                  className="p-1 text-green-700 hover:text-green-900"
                  aria-label="Dismiss order alert"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'home' && (
            <DashboardHome
              orders={orders}
              loadingOrders={loadingData}
              isGlobalAdmin={isGlobalAdmin}
              onNavigateTab={setActiveTab}
              onUpdateOrderStatus={handleUpdateOrderStatus}
            />
          )}

          {activeTab === 'orders' && (
            <OrdersView
              orders={orders}
              loading={loadingData}
              isGlobalAdmin={isGlobalAdmin}
              shops={shops}
              activeShopId={partnerShopId}
              onUpdateOrderStatus={handleUpdateOrderStatus}
            />
          )}

          {activeTab === 'products' && (
            <ProductsView
              products={syncedProducts}
              marketPrices={marketPrices}
              categories={categories}
              loading={loadingData}
              sessionToken={sessionToken}
              firebaseReady={Boolean(firebaseUser && firebaseAdminStatus === 'authorized')}
              firebaseUserUid={firebaseUser?.uid || null}
              activeShopId={partnerShopId}
              shopOwnerUid={firebaseUser?.uid || null}
              isGlobalAdmin={isGlobalAdmin}
              shops={shops}
              onRequireFirebaseAuth={handleConnectFirebase}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView customers={customers} orders={orders} loading={loadingData} />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              account={account}
              sessionToken={sessionToken}
              firebaseUser={firebaseUser}
              activeShopId={partnerShopId}
              currentShop={currentShop}
              isGlobalAdmin={isGlobalAdmin}
              onAccountUpdated={(updated) => {
                setAccount(updated);
                if (updated.shopId) setPartnerShopId(updated.shopId);
                setShopVerifyNonce((n) => n + 1);
              }}
              onLogout={handleLogout}
            />
          )}

          {activeTab === 'admin' && (
            <AdminControlView
              storeName={account.storeName}
              sessionToken={sessionToken}
              adminKeyVerified={adminKeyVerified}
              hasAdminKeyConfigured={Boolean(account.hasAdminKey)}
              storeSettings={storeSettings}
              shops={shops}
              blacklistedShops={blacklistedShops}
              isGlobalAdmin={isGlobalAdmin}
              products={syncedProducts}
              marketPrices={marketPrices}
              categories={categories}
              orders={orders}
              customersCount={customers.length}
              loading={loadingData}
              firebaseReady={Boolean(firebaseUser && firebaseAdminStatus === 'authorized')}
              firebaseUserUid={firebaseUser?.uid || null}
              onAdminKeyVerified={() => setAdminKeyVerified(true)}
              onLockAdmin={handleLockAdmin}
              onRequireFirebaseAuth={handleConnectFirebase}
              onNavigateTab={setActiveTab}
              onUpdateOrderStatus={handleUpdateOrderStatus}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (Home, Orders, Products, Customers, Profile) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_16px_rgba(15,23,42,0.04)] pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
                  active ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-emerald-600"
                  />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
                {item.id === 'orders' && incomingCount > 0 && (
                  <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                    {incomingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <GroceryPartnerWorkspace />
    </ErrorBoundary>
  );
}
