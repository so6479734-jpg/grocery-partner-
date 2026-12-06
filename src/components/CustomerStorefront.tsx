import React, { useEffect, useMemo, useRef, useState } from 'react';
import { type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  Minus,
  Package,
  Plus,
  Search,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { formatRupees } from '../lib/currency';
import {
  db,
  FIREBASE_META,
  handleFirestoreError,
  OperationType,
  signInWithGoogleWorkspace,
  signOutFirebase,
  toDateSafe,
} from '../lib/firebase';
import type {
  CartItem,
  Category,
  MarketPrice,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  Shop,
  StoreSettings,
} from '../types';

interface CustomerStorefrontProps {
  firebaseAuthReady: boolean;
  firebaseUser: FirebaseUser | null;
  onOpenPartnerPortal: (mode?: 'login' | 'admin_login') => void;
}

type StoreViewTab = 'shop' | 'stores' | 'orders';

interface StoreOption {
  shopId: string;
  ownerUid: string;
  storeName: string;
  area: string;
  isOpen: boolean;
  acceptingOrders: boolean;
  isActive: boolean;
  deliveryFee: number;
  freeDeliveryAbove: number;
  minOrderAmount: number;
  autoHideOutOfStock: boolean;
  announcement: string;
  fromShopsCollection: boolean;
}

const VALID_ORDER_STATUSES = new Set<OrderStatus>([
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

const STATUS_BADGE: Record<OrderStatus, { label: string; tone: string }> = {
  new: { label: 'Placed · Waiting Confirmation', tone: 'text-green-700' },
  pending: { label: 'Pending Store Confirmation', tone: 'text-amber-700' },
  accepted: { label: 'Accepted by Store', tone: 'text-emerald-700' },
  preparing: { label: 'Packing Your Groceries', tone: 'text-amber-700' },
  ready_for_delivery: { label: 'Packed & Ready', tone: 'text-green-700' },
  out_for_delivery: { label: 'Out for Delivery', tone: 'text-green-800' },
  delivered: { label: 'Delivered', tone: 'text-green-800' },
  completed: { label: 'Completed', tone: 'text-slate-800' },
  rejected: { label: 'Rejected by Store', tone: 'text-red-700' },
  cancelled: { label: 'Cancelled', tone: 'text-red-700' },
};

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 28);
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export const CustomerStorefront: React.FC<CustomerStorefrontProps> = ({
  firebaseAuthReady,
  firebaseUser,
  onOpenPartnerPortal,
}) => {
  const [activeTab, setActiveTab] = useState<StoreViewTab>('shop');
  const [shops, setShops] = useState<Shop[]>([]);
  const [blacklistedShopIds, setBlacklistedShopIds] = useState<Set<string>>(new Set());
  const [legacySettings, setLegacySettings] = useState<StoreSettings | null>(null);
  const [selectedShopId, setSelectedShopId] = useState<string>('main');

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [marketPrices, setMarketPrices] = useState<Record<string, MarketPrice>>({});
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');

  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [orderSuccessBanner, setOrderSuccessBanner] = useState<string | null>(null);

  // Customer checkout profile fields
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash on Delivery' | 'UPI on Delivery'>('Cash on Delivery');
  const [orderNotes, setOrderNotes] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  // Idempotency lock: regenerated only after cart changes or order completes
  const [checkoutSessionKey, setCheckoutSessionKey] = useState<string>(() => createIdempotencyKey());
  const placingOrderRef = useRef(false);

  // Auto-populate customer profile from Firebase Auth + /customers/{uid}
  useEffect(() => {
    if (!firebaseUser) return;
    if (!custName && firebaseUser.displayName) {
      setCustName(firebaseUser.displayName);
    }
    let cancelled = false;
    getDoc(doc(db, 'customers', firebaseUser.uid))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const d = snap.data();
        if (typeof d.name === 'string' && d.name.trim()) setCustName(d.name);
        if (typeof d.phone === 'string' && d.phone.trim()) setCustPhone(d.phone);
        if (typeof d.address === 'string' && d.address.trim()) setCustAddress(d.address);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [firebaseUser]);

  // Real-time Firestore listeners for Customer Storefront (requires signed-in Firebase user per security rules)
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser) {
      setShops([]);
      setBlacklistedShopIds(new Set());
      setLegacySettings(null);
      setCategories([]);
      setProducts([]);
      setMarketPrices({});
      setCustomerOrders([]);
      setLoadingCatalog(false);
      return;
    }

    setLoadingCatalog(true);

    const unsubBlacklist = onSnapshot(
      query(collection(db, 'blacklisted_shops'), where('active', '==', true)),
      (snapshot) => {
        const nextSet = new Set<string>();
        for (const d of snapshot.docs) {
          const data = d.data();
          if (data.active === true) {
            nextSet.add(String(data.shopId || d.id));
          }
        }
        setBlacklistedShopIds(nextSet);
      },
      () => {}
    );

    const unsubShops = onSnapshot(
      query(collection(db, 'shops'), where('isActive', '==', true)),
      (snapshot) => {
        const list: Shop[] = snapshot.docs.map((d) => {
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
            announcement: typeof data.announcement === 'string' ? data.announcement : undefined,
            createdAt: toDateSafe(data.createdAt),
            updatedAt: toDateSafe(data.updatedAt),
          };
        });
        setShops(list);
      },
      () => {}
    );

    const unsubLegacySettings = onSnapshot(
      doc(db, 'storeSettings', 'main'),
      (snap) => {
        if (!snap.exists()) {
          setLegacySettings(null);
          return;
        }
        const data = snap.data();
        setLegacySettings({
          id: snap.id,
          storeName: String(data.storeName || 'FRESH KIRANA Store'),
          storeOpen: Boolean(data.storeOpen ?? true),
          acceptingOrders: Boolean(data.acceptingOrders ?? true),
          deliveryFee: Number(data.deliveryFee ?? 0) || 0,
          freeDeliveryAbove: Number(data.freeDeliveryAbove ?? 0) || 0,
          minOrderAmount: Number(data.minOrderAmount ?? 0) || 0,
          autoHideOutOfStock: Boolean(data.autoHideOutOfStock ?? true),
          orderSoundEnabled: Boolean(data.orderSoundEnabled ?? true),
          announcement: typeof data.announcement === 'string' ? data.announcement : '',
          updatedBy: String(data.updatedBy || ''),
          createdAt: toDateSafe(data.createdAt),
          updatedAt: toDateSafe(data.updatedAt),
        });
      },
      () => {}
    );

    const unsubCategories = onSnapshot(
      query(collection(db, 'categories'), where('isActive', '==', true)),
      (snapshot) => {
        setCategories(
          snapshot.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
                shopOwnerUid: typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
                name: String(data.name || ''),
                slug: String(data.slug || d.id),
                description: typeof data.description === 'string' ? data.description : undefined,
                imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : undefined,
                sortOrder: Number(data.sortOrder ?? 0),
                isActive: Boolean(data.isActive ?? true),
                createdAt: toDateSafe(data.createdAt),
                updatedAt: toDateSafe(data.updatedAt),
              };
            })
            .sort((a, b) => a.sortOrder - b.sortOrder)
        );
      },
      () => {}
    );

    const unsubProducts = onSnapshot(
      query(collection(db, 'products'), where('isAvailable', '==', true)),
      (snapshot) => {
        setProducts(
          snapshot.docs
            .map((d) => {
              const data = d.data();
              const stockNum = Math.max(0, Number(data.stock ?? 0) || 0);
              return {
                id: d.id,
                shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
                shopOwnerUid: typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
                name: String(data.name || data.title || 'Grocery Item'),
                categoryId: String(data.categoryId || ''),
                categoryName: String(data.categoryName || 'Groceries'),
                description: typeof data.description === 'string' ? data.description : undefined,
                price: Number(data.price ?? 0) || 0,
                unit: String(data.unit || '1 unit'),
                stock: stockNum,
                isAvailable: stockNum > 0 && Boolean(data.isAvailable ?? true),
                imageUrl:
                  typeof data.imageUrl === 'string'
                    ? data.imageUrl
                    : typeof data.image === 'string'
                      ? data.image
                      : undefined,
                sku: typeof data.sku === 'string' ? data.sku : undefined,
                createdAt: toDateSafe(data.createdAt),
                updatedAt: toDateSafe(data.updatedAt),
              };
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        );
        setLoadingCatalog(false);
      },
      (err) => {
        setLoadingCatalog(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'products');
        } catch {
          // surfaced cleanly
        }
      }
    );

    const unsubMarketPrices = onSnapshot(
      query(collection(db, 'market_prices'), where('isActive', '==', true)),
      (snapshot) => {
        const nextPrices: Record<string, MarketPrice> = {};
        for (const d of snapshot.docs) {
          const data = d.data();
          const productId = String(data.productId || d.id);
          nextPrices[productId] = {
            id: d.id,
            productId,
            shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
            shopOwnerUid: typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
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

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('customerId', '==', firebaseUser.uid)),
      (snapshot) => {
        const list: Order[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            const rawItems = Array.isArray(data.items) ? data.items : [];
            const items: OrderItem[] = rawItems.map((it: Record<string, unknown>) => ({
              productId: String(it.productId || ''),
              productName: String(it.productName || 'Item'),
              productImage: typeof it.productImage === 'string' ? it.productImage : undefined,
              quantity: Number(it.quantity ?? 1),
              price: Number(it.price ?? 0),
            }));
            const rawStatus = String(data.status || 'new')
              .trim()
              .toLowerCase()
              .replace(/\s+/g, '_') as OrderStatus;
            return {
              id: d.id,
              orderNumber: String(data.orderNumber || d.id),
              shopId: typeof data.shopId === 'string' ? data.shopId : undefined,
              shopName: typeof data.shopName === 'string' ? data.shopName : undefined,
              shopOwnerUid: typeof data.shopOwnerUid === 'string' ? data.shopOwnerUid : undefined,
              idempotencyKey: typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined,
              customerId: String(data.customerId || ''),
              customerName: String(data.customerName || ''),
              customerPhone: String(data.customerPhone || ''),
              deliveryAddress: String(data.deliveryAddress || ''),
              deliveryFee: data.deliveryFee !== undefined ? Number(data.deliveryFee) || 0 : undefined,
              totalAmount: Number(data.totalAmount ?? 0) || 0,
              paymentMethod: String(data.paymentMethod || 'Cash on Delivery'),
              paymentStatus: data.paymentStatus,
              stockDeducted: Boolean(data.stockDeducted),
              status: VALID_ORDER_STATUSES.has(rawStatus) ? rawStatus : 'pending',
              itemCount: Number(data.itemCount ?? (items.length || 1)),
              items,
              notes: typeof data.notes === 'string' ? data.notes : undefined,
              rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
              createdAt: toDateSafe(data.createdAt),
              updatedAt: toDateSafe(data.updatedAt),
            };
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        setCustomerOrders(list);
      },
      () => {}
    );

    return () => {
      unsubBlacklist();
      unsubShops();
      unsubLegacySettings();
      unsubCategories();
      unsubProducts();
      unsubMarketPrices();
      unsubOrders();
    };
  }, [firebaseAuthReady, firebaseUser]);

  // Build available store directory (excluding blacklisted shops)
  const storeOptions = useMemo<StoreOption[]>(() => {
    const mapped: StoreOption[] = shops
      .filter((s) => !s.isBlacklisted && !blacklistedShopIds.has(s.shopId))
      .map((s) => ({
        shopId: s.shopId,
        ownerUid: s.ownerUid,
        storeName: s.storeName,
        area: s.area || 'Local Kirana Delivery',
        isOpen: s.isOpen,
        acceptingOrders: s.acceptingOrders,
        isActive: s.isActive,
        deliveryFee: s.deliveryFee,
        freeDeliveryAbove: s.freeDeliveryAbove,
        minOrderAmount: s.minOrderAmount,
        autoHideOutOfStock: s.autoHideOutOfStock,
        announcement: s.announcement || '',
        fromShopsCollection: true,
      }));

    const hasMain = mapped.some((s) => s.shopId === 'main');
    if (!hasMain && !blacklistedShopIds.has('main') && legacySettings) {
      mapped.unshift({
        shopId: 'main',
        ownerUid: legacySettings.updatedBy || '',
        storeName: legacySettings.storeName,
        area: 'Primary Kirana Store',
        isOpen: legacySettings.storeOpen,
        acceptingOrders: legacySettings.acceptingOrders,
        isActive: true,
        deliveryFee: legacySettings.deliveryFee,
        freeDeliveryAbove: legacySettings.freeDeliveryAbove,
        minOrderAmount: legacySettings.minOrderAmount,
        autoHideOutOfStock: legacySettings.autoHideOutOfStock,
        announcement: legacySettings.announcement || '',
        fromShopsCollection: false,
      });
    } else if (mapped.length === 0 && !blacklistedShopIds.has('main') && shops.length === 0) {
      mapped.push({
        shopId: 'main',
        ownerUid: '',
        storeName: 'FRESH KIRANA Store',
        area: 'Neighborhood Kirana',
        isOpen: true,
        acceptingOrders: true,
        isActive: true,
        deliveryFee: 25,
        freeDeliveryAbove: 299,
        minOrderAmount: 99,
        autoHideOutOfStock: true,
        announcement: '',
        fromShopsCollection: false,
      });
    }

    return mapped;
  }, [shops, blacklistedShopIds, legacySettings]);

  // Keep selectedShopId valid whenever storeOptions updates
  useEffect(() => {
    if (storeOptions.length === 0) return;
    if (!storeOptions.some((s) => s.shopId === selectedShopId)) {
      setSelectedShopId(storeOptions[0].shopId);
    }
  }, [storeOptions, selectedShopId]);

  const activeShop = useMemo<StoreOption>(
    () =>
      storeOptions.find((s) => s.shopId === selectedShopId) ||
      storeOptions[0] || {
        shopId: 'unavailable',
        ownerUid: '',
        storeName: 'No Active Storefront',
        area: 'Currently Unavailable',
        isOpen: false,
        acceptingOrders: false,
        isActive: false,
        deliveryFee: 0,
        freeDeliveryAbove: 0,
        minOrderAmount: 0,
        autoHideOutOfStock: true,
        announcement: '',
        fromShopsCollection: false,
      },
    [storeOptions, selectedShopId]
  );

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

  // Scope categories & products to selected shop (excluding blacklisted shops)
  const shopCategories = useMemo(() => {
    return categories.filter((c) => {
      const itemShop = c.shopId || 'main';
      return !blacklistedShopIds.has(itemShop) && itemShop === activeShop.shopId;
    });
  }, [categories, blacklistedShopIds, activeShop.shopId]);

  const shopProducts = useMemo(() => {
    return syncedProducts.filter((p) => {
      const itemShop = p.shopId || 'main';
      if (blacklistedShopIds.has(itemShop) || itemShop !== activeShop.shopId) return false;
      if (activeShop.autoHideOutOfStock && p.stock <= 0) return false;
      return p.isAvailable;
    });
  }, [syncedProducts, blacklistedShopIds, activeShop.shopId, activeShop.autoHideOutOfStock]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shopProducts.filter((p) => {
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      );
    });
  }, [shopProducts, selectedCategoryId, searchQuery]);

  // Real-time Market Price & Stock Sync across Cart
  useEffect(() => {
    if (cart.length === 0) return;
    const productById = new Map(syncedProducts.map((p) => [p.id, p]));
    const changedMessages: string[] = [];
    let modified = false;

    const syncedCart = cart.map((item) => {
      const live = productById.get(item.productId);
      if (!live || !live.isAvailable || live.stock <= 0) {
        if (item.isAvailable || item.maxStock !== 0) {
          modified = true;
          changedMessages.push(`${item.productName} is now out of stock`);
          return { ...item, maxStock: 0, isAvailable: false };
        }
        return item;
      }

      const nextQty = Math.min(item.quantity, live.stock);
      if (live.price !== item.price) {
        modified = true;
        changedMessages.push(
          `${item.productName} market price updated (${formatRupees(item.price)} → ${formatRupees(live.price)})`
        );
      }
      if (nextQty !== item.quantity) {
        modified = true;
        changedMessages.push(`${item.productName} qty adjusted to available stock (${live.stock})`);
      }
      if (
        live.price !== item.price ||
        live.stock !== item.maxStock ||
        nextQty !== item.quantity ||
        !item.isAvailable
      ) {
        modified = true;
        return {
          ...item,
          price: live.price,
          maxStock: live.stock,
          quantity: nextQty,
          isAvailable: true,
          imageUrl: live.imageUrl || item.imageUrl,
          productName: live.name,
        };
      }
      return item;
    });

    if (modified) {
      setCart(syncedCart);
      setCheckoutSessionKey(createIdempotencyKey());
      if (changedMessages.length > 0) {
        setSyncNotice(changedMessages.join(' · '));
      }
    }
  }, [syncedProducts, cart]);

  const handleSelectShop = (shopId: string) => {
    if (shopId === selectedShopId) return;
    if (cart.length > 0 && cart.some((item) => item.shopId !== shopId)) {
      setCart([]);
      setSyncNotice('Cart cleared because you switched to a different Kirana store.');
      setCheckoutSessionKey(createIdempotencyKey());
    }
    setSelectedCategoryId('all');
    setSelectedShopId(shopId);
    setActiveTab('shop');
  };

  const handleAddToCart = (product: Product) => {
    setCheckoutError(null);
    const productShopId = product.shopId || 'main';
    setCart((prev) => {
      const fromOtherShop = prev.some((it) => it.shopId !== productShopId);
      const base = fromOtherShop ? [] : prev;
      if (fromOtherShop) {
        setSyncNotice(`Started a fresh cart for ${activeShop.storeName}.`);
      }
      const existing = base.find((it) => it.productId === product.id);
      if (existing) {
        if (existing.quantity >= product.stock) return base;
        return base.map((it) =>
          it.productId === product.id
            ? { ...it, quantity: Math.min(product.stock, it.quantity + 1), price: product.price, maxStock: product.stock }
            : it
        );
      }
      return [
        ...base,
        {
          productId: product.id,
          shopId: productShopId,
          productName: product.name,
          unit: product.unit,
          price: product.price,
          quantity: 1,
          imageUrl: product.imageUrl,
          maxStock: product.stock,
          isAvailable: product.isAvailable,
        },
      ];
    });
    setCheckoutSessionKey(createIdempotencyKey());
  };

  const handleUpdateCartQty = (productId: string, delta: number) => {
    setCheckoutError(null);
    setCart((prev) =>
      prev
        .map((it) => {
          if (it.productId !== productId) return it;
          const next = it.quantity + delta;
          if (next <= 0) return null;
          return { ...it, quantity: Math.min(it.maxStock || next, next) };
        })
        .filter((it): it is CartItem => it !== null)
    );
    setCheckoutSessionKey(createIdempotencyKey());
  };

  const handleRemoveCartItem = (productId: string) => {
    setCart((prev) => prev.filter((it) => it.productId !== productId));
    setCheckoutSessionKey(createIdempotencyKey());
  };

  const cartStats = useMemo(() => {
    const subtotal = cart.reduce((sum, it) => sum + it.price * it.quantity, 0);
    const totalUnits = cart.reduce((sum, it) => sum + it.quantity, 0);
    const unavailableItems = cart.filter((it) => !it.isAvailable || it.maxStock <= 0);
    const qualifiesFreeDelivery =
      activeShop.freeDeliveryAbove > 0 && subtotal >= activeShop.freeDeliveryAbove;
    const deliveryFee =
      cart.length === 0 || qualifiesFreeDelivery ? 0 : activeShop.deliveryFee;
    const grandTotal = Number((subtotal + deliveryFee).toFixed(2));
    return {
      subtotal: Number(subtotal.toFixed(2)),
      totalUnits,
      unavailableItems,
      deliveryFee: Number(deliveryFee.toFixed(2)),
      grandTotal,
      belowMinOrder: activeShop.minOrderAmount > 0 && grandTotal < activeShop.minOrderAmount,
    };
  }, [cart, activeShop]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    const res = await signInWithGoogleWorkspace();
    if (!res.ok && res.error) {
      setAuthError(res.error);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (placingOrderRef.current) return;
    setCheckoutError(null);

    if (!firebaseUser) {
      setCheckoutError('Please sign in with Google first to place your order.');
      return;
    }
    if (!firebaseUser.emailVerified) {
      setCheckoutError('Your Google account email must be verified to place orders.');
      return;
    }
    if (cart.length === 0) {
      setCheckoutError('Your cart is empty.');
      return;
    }
    if (cartStats.unavailableItems.length > 0) {
      setCheckoutError('Remove out-of-stock items from your cart before checkout.');
      return;
    }
    if (blacklistedShopIds.has(activeShop.shopId) || !activeShop.isActive || !activeShop.isOpen || !activeShop.acceptingOrders) {
      setCheckoutError(`${activeShop.storeName} is currently closed, blacklisted, or not accepting orders.`);
      return;
    }

    const cleanName = custName.trim();
    const cleanPhone = custPhone.trim();
    const cleanAddress = custAddress.trim();
    if (cleanName.length < 2) {
      setCheckoutError('Enter your full name (at least 2 characters).');
      return;
    }
    if (cleanPhone.length < 7) {
      setCheckoutError('Enter a valid phone number.');
      return;
    }
    if (cleanAddress.length < 4) {
      setCheckoutError('Enter your complete delivery address.');
      return;
    }

    placingOrderRef.current = true;
    setPlacingOrder(true);

    const idemKey = checkoutSessionKey;
    const orderId = `ord_${idemKey}`;
    const orderNumber = `FK-${idemKey.slice(0, 6).toUpperCase()}`;
    const targetShopId = activeShop.shopId;

    try {
      await runTransaction(db, async (tx) => {
        // 1. Prevent duplicate order submission using /orderIdempotency/{idemKey}
        const idemRef = doc(db, 'orderIdempotency', idemKey);
        const idemSnap = await tx.get(idemRef);
        if (idemSnap.exists()) {
          throw new Error('This order was already submitted. Check My Orders for live status.');
        }

        // 2. Verify live shop availability & blacklist status inside transaction
        let resolvedShopName = activeShop.storeName;
        let resolvedOwnerUid = activeShop.ownerUid;
        let resolvedDeliveryFee = activeShop.deliveryFee;
        let resolvedFreeAbove = activeShop.freeDeliveryAbove;
        let resolvedMinOrder = activeShop.minOrderAmount;
        let hasShopDoc = false;

        const blRef = doc(db, 'blacklisted_shops', targetShopId);
        const shopRef = doc(db, 'shops', targetShopId);
        const [blSnap, shopSnap] = await Promise.all([tx.get(blRef), tx.get(shopRef)]);
        if (blSnap.exists() && blSnap.data().active === true) {
          throw new Error(`Shop "${resolvedShopName}" is currently blacklisted and cannot accept orders.`);
        }
        if (shopSnap.exists()) {
          hasShopDoc = true;
          const s = shopSnap.data();
          if (s.isBlacklisted === true || !s.isActive || !s.isOpen || !s.acceptingOrders) {
            throw new Error(`${s.storeName || resolvedShopName} is unavailable or paused. Checkout cancelled.`);
          }
          resolvedShopName = String(s.storeName || resolvedShopName);
          resolvedOwnerUid = String(s.ownerUid || '');
          resolvedDeliveryFee = Number(s.deliveryFee ?? 0) || 0;
          resolvedFreeAbove = Number(s.freeDeliveryAbove ?? 0) || 0;
          resolvedMinOrder = Number(s.minOrderAmount ?? 0) || 0;
        }

        // 3. Re-read live market prices & stock for every cart item
        const verifiedItems: OrderItem[] = [];
        let verifiedSubtotal = 0;

        for (const cartItem of cart) {
          const prodRef = doc(db, 'products', cartItem.productId);
          const mpRef = doc(db, 'market_prices', cartItem.productId);
          const [prodSnap, mpSnap] = await Promise.all([tx.get(prodRef), tx.get(mpRef)]);
          if (!prodSnap.exists()) {
            throw new Error(`${cartItem.productName} is no longer available.`);
          }
          const p = prodSnap.data();
          const liveStock = Math.max(0, Number(p.stock ?? 0) || 0);
          const liveAvail = Boolean(p.isAvailable ?? true) && liveStock > 0;
          const mpData = mpSnap.exists() && mpSnap.data().isActive === true ? mpSnap.data() : null;
          const livePrice = Number((mpData ? mpData.price : p.price) ?? 0) || 0;

          if (!liveAvail || liveStock < cartItem.quantity) {
            throw new Error(
              `${p.name || cartItem.productName} only has ${liveStock} in stock right now. Please update your cart.`
            );
          }

          const lineItem: OrderItem = {
            productId: cartItem.productId,
            productName: String(p.name || cartItem.productName).slice(0, 120),
            quantity: cartItem.quantity,
            price: Number(livePrice.toFixed(2)),
          };
          if (typeof p.imageUrl === 'string' && p.imageUrl) {
            lineItem.productImage = p.imageUrl.slice(0, 1500);
          } else if (cartItem.imageUrl) {
            lineItem.productImage = cartItem.imageUrl.slice(0, 1500);
          }

          verifiedSubtotal += lineItem.price * lineItem.quantity;
          verifiedItems.push(lineItem);
        }

        const fee =
          resolvedFreeAbove > 0 && verifiedSubtotal >= resolvedFreeAbove
            ? 0
            : resolvedDeliveryFee;
        const verifiedTotal = Number((verifiedSubtotal + fee).toFixed(2));

        if (resolvedMinOrder > 0 && verifiedTotal < resolvedMinOrder) {
          throw new Error(
            `Minimum order for ${resolvedShopName} is ${formatRupees(resolvedMinOrder)}.`
          );
        }

        // 4. Write idempotency lock, order, and partner notification atomically
        tx.set(idemRef, {
          customerId: firebaseUser.uid,
          orderId,
          shopId: targetShopId,
          createdAt: serverTimestamp(),
        });

        const orderPayload: Record<string, unknown> = {
          orderNumber,
          idempotencyKey: idemKey,
          customerId: firebaseUser.uid,
          customerName: cleanName.slice(0, 100),
          customerPhone: cleanPhone.slice(0, 25),
          deliveryAddress: cleanAddress.slice(0, 400),
          deliveryFee: Number(fee.toFixed(2)),
          totalAmount: verifiedTotal,
          paymentMethod,
          paymentStatus: 'pending',
          stockDeducted: false,
          status: 'new',
          itemCount: verifiedItems.reduce((sum, it) => sum + it.quantity, 0),
          items: verifiedItems,
          shopName: resolvedShopName.slice(0, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (hasShopDoc) {
          orderPayload.shopId = targetShopId;
          if (resolvedOwnerUid) {
            orderPayload.shopOwnerUid = resolvedOwnerUid;
          }
        }
        if (orderNotes.trim()) {
          orderPayload.notes = orderNotes.trim().slice(0, 500);
        }

        tx.set(doc(db, 'orders', orderId), orderPayload);

        const notifPayload: Record<string, unknown> = {
          orderId,
          orderNumber,
          title: `New Order ${orderNumber}`.slice(0, 120),
          body: `${cleanName.slice(0, 60)} placed an order for ${formatRupees(verifiedTotal)}`.slice(0, 300),
          read: false,
          createdAt: serverTimestamp(),
        };
        if (hasShopDoc) {
          notifPayload.shopId = targetShopId;
          if (resolvedOwnerUid) {
            notifPayload.shopOwnerUid = resolvedOwnerUid;
          }
        }
        tx.set(doc(db, 'notifications', `notif_${orderId}`), notifPayload);
      });

      // Upsert customer delivery profile safely without resetting stats
      const custRef = doc(db, 'customers', firebaseUser.uid);
      const custSnap = await getDoc(custRef).catch(() => null);
      if (custSnap && custSnap.exists()) {
        await updateDoc(custRef, {
          name: cleanName.slice(0, 100),
          phone: cleanPhone.slice(0, 25),
          email: (firebaseUser.email || '').slice(0, 150),
          address: cleanAddress.slice(0, 400),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else {
        await setDoc(custRef, {
          uid: firebaseUser.uid,
          name: cleanName.slice(0, 100),
          phone: cleanPhone.slice(0, 25),
          email: (firebaseUser.email || '').slice(0, 150),
          address: cleanAddress.slice(0, 400),
          totalOrders: 0,
          totalSpent: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setCheckoutSessionKey(createIdempotencyKey());
      setOrderSuccessBanner(`Order ${orderNumber} sent to ${activeShop.storeName} in real time.`);
      setActiveTab('orders');
    } catch (err) {
      setCheckoutError(
        err instanceof Error ? err.message : 'Could not place order. Please review your cart.'
      );
    } finally {
      placingOrderRef.current = false;
      setPlacingOrder(false);
    }
  };

  const handleCancelOrder = async (order: Order) => {
    if (!firebaseUser) return;
    if (order.status !== 'new' && order.status !== 'pending') return;
    setCancellingOrderId(order.id);
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const qtyInCart = (productId: string) =>
    cart.find((it) => it.productId === productId)?.quantity || 0;

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Top Header: FreshKirana Brand + Top-Right Login Options */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="h-14 sm:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <img
              src="/src/assets/images/grocery_partner_icon_1795618351135.jpg"
              alt="FRESH KIRANA Storefront"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
            />
            <span className="text-base font-bold tracking-wide text-slate-900 whitespace-nowrap">
              FRESH KIRANA
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!firebaseUser && (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700 transition-colors min-h-[40px] whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Customer Login
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenPartnerPortal('admin_login')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Shield className="w-3.5 h-3.5 text-green-600" />
              Admin Login
            </button>
          </div>
        </div>

        {/* Storefront Options Bar Directly Below FreshKirana (Shown After Customer Sign-In) */}
        {firebaseUser && (
          <nav
            aria-label="Storefront Navigation"
            className="hidden md:flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-2 border-t border-slate-100 bg-slate-50/70"
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('shop')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'shop'
                    ? 'bg-green-600 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                Shop
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('stores')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'stores'
                    ? 'bg-green-600 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                Stores ({storeOptions.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('orders')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'orders'
                    ? 'bg-green-600 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                My Orders ({customerOrders.length})
              </button>
              <button
                type="button"
                onClick={() => onOpenPartnerPortal('login')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-white hover:text-slate-900 whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5 text-green-600" />
                Store Owner Sign In
              </button>
            </div>

            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-green-700 transition-colors min-h-[38px] whitespace-nowrap shrink-0"
              aria-label="Open shopping cart"
            >
              <ShoppingCart className="w-4 h-4" />
              <span>Cart ({cartStats.totalUnits})</span>
              {cartStats.totalUnits > 0 && (
                <span className="font-mono tabular-nums">· {formatRupees(cartStats.grandTotal)}</span>
              )}
            </button>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-12 space-y-6">
        {/* Google Auth Gate Banner when Customer isn't signed in */}
        {firebaseAuthReady && !firebaseUser && (
          <section className="rounded-2xl border border-slate-200 bg-slate-50 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h1 className="text-xl font-bold text-slate-900">
                Order FRESH KIRANA &amp; Daily Groceries Online
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Sign in with Google to browse live partner stores, check real-time market prices &amp; stock, place orders, and track delivery status instantly.
              </p>
              {authError && (
                <p className="text-xs text-red-600 font-medium pt-1">{authError}</p>
              )}
            </div>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 px-5 py-3 text-sm font-semibold text-white hover:bg-green-700 transition-colors min-h-[44px] whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Google
            </button>
          </section>
        )}

        {/* Active Store & Account Bar */}
        {firebaseUser && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Store className="w-4 h-4 text-green-600 shrink-0" />
                <h1 className="text-lg font-bold text-slate-900 truncate">{activeShop.storeName}</h1>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span
                  className={`text-xs font-semibold ${
                    activeShop.isOpen && activeShop.acceptingOrders
                      ? 'text-green-700'
                      : 'text-red-600'
                  }`}
                >
                  {activeShop.isOpen && activeShop.acceptingOrders
                    ? 'Open & Accepting Orders'
                    : !activeShop.isOpen
                      ? 'Store Closed'
                      : 'Orders Paused'}
                </span>
              </div>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{activeShop.area}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Delivery: {activeShop.deliveryFee === 0 ? 'Free' : formatRupees(activeShop.deliveryFee)}
                </span>
                {activeShop.freeDeliveryAbove > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Free above {formatRupees(activeShop.freeDeliveryAbove)}
                    </span>
                  </>
                )}
                {activeShop.minOrderAmount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Min order {formatRupees(activeShop.minOrderAmount)}
                    </span>
                  </>
                )}
              </div>
              {activeShop.announcement && (
                <div className="text-xs font-medium text-green-800 pt-1">
                  {activeShop.announcement}
                </div>
              )}
              <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                <span>Customer ID: {firebaseUser.uid}</span>
                <span aria-hidden="true">·</span>
                <span>Project ID: {FIREBASE_META.projectId}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {storeOptions.length > 1 && (
                <select
                  aria-label="Select Kirana Store"
                  value={activeShop.shopId}
                  onChange={(e) => handleSelectShop(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-green-600 min-h-[40px]"
                >
                  {storeOptions.map((s) => (
                    <option key={s.shopId} value={s.shopId}>
                      {s.storeName} {s.isOpen && s.acceptingOrders ? '' : '(Closed)'}
                    </option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center gap-2 text-xs text-slate-600 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <span className="truncate max-w-[160px] font-medium text-slate-800">
                  {firebaseUser.email}
                </span>
                <button
                  type="button"
                  onClick={() => signOutFirebase().catch(() => {})}
                  className="text-red-600 hover:text-red-700 font-semibold inline-flex items-center gap-1"
                  title="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            </div>
          </section>
        )}

        {syncNotice && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
              {syncNotice}
            </span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="p-1 text-amber-700 hover:text-amber-900"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {orderSuccessBanner && (
          <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-900 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-green-700" />
              {orderSuccessBanner}
            </span>
            <button
              type="button"
              onClick={() => setOrderSuccessBanner(null)}
              className="p-1 text-green-700 hover:text-green-900"
              aria-label="Dismiss confirmation"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: SHOP CATALOG */}
        {activeTab === 'shop' && firebaseUser && (
          <div className="space-y-5">
            {/* Search & Category Strip */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search atta, rice, dal, mustard oil, spices..."
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-green-600 min-h-[44px]"
                />
              </div>
            </div>

            {shopCategories.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px] border ${
                    selectedCategoryId === 'all'
                      ? 'bg-green-600 border-green-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  All Items ({shopProducts.length})
                </button>
                {shopCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px] border ${
                      selectedCategoryId === cat.id
                        ? 'bg-green-600 border-green-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            )}

            {/* Product Grid */}
            {loadingCatalog ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
                <div className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
                <div className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
                <div className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-12 text-center">
                <Package className="w-8 h-8 text-slate-400 mx-auto mb-2.5" />
                <h2 className="text-base font-bold text-slate-900">
                  No available items in {activeShop.storeName}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Try clearing your search filter or check another partner store.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {filteredProducts.map((product) => {
                  const inCart = qtyInCart(product.id);
                  const storeAccepting = activeShop.isOpen && activeShop.acceptingOrders;
                  return (
                    <article
                      key={product.id}
                      className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        <div className="aspect-[4/3] bg-slate-50 relative overflow-hidden">
                          {product.imageUrl ? (
                            <img
                              src={product.imageUrl}
                              alt={product.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <Package className="w-8 h-8" />
                            </div>
                          )}
                        </div>
                        <div className="p-4 space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-500 truncate">
                            {product.categoryName} · {product.unit}
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 leading-snug line-clamp-2">
                            {product.name}
                          </h3>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {product.stock <= 5 ? `Only ${product.stock} left` : `${product.stock} in stock`}
                          </div>
                        </div>
                      </div>

                      <div className="px-4 pb-4 pt-2 flex items-center justify-between gap-2">
                        <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                          {formatRupees(product.price)}
                        </div>

                        {inCart > 0 ? (
                          <div className="inline-flex items-center rounded-xl border border-green-600 bg-green-50">
                            <button
                              type="button"
                              onClick={() => handleUpdateCartQty(product.id, -1)}
                              className="w-8 h-9 flex items-center justify-center text-green-700 hover:bg-green-100 rounded-l-xl"
                              aria-label={`Remove one ${product.name}`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2.5 text-xs font-mono font-bold text-green-800 tabular-nums">
                              {inCart}
                            </span>
                            <button
                              type="button"
                              disabled={inCart >= product.stock}
                              onClick={() => handleUpdateCartQty(product.id, 1)}
                              className="w-8 h-9 flex items-center justify-center text-green-700 hover:bg-green-100 disabled:opacity-40 rounded-r-xl"
                              aria-label={`Add one more ${product.name}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={!storeAccepting || product.stock <= 0}
                            onClick={() => handleAddToCart(product)}
                            className="inline-flex items-center gap-1 rounded-xl bg-green-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:bg-slate-200 disabled:text-slate-500 min-h-[38px]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: REGISTERED PARTNER STORES */}
        {activeTab === 'stores' && firebaseUser && (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Available Partner Kirana Stores</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live store registration, open/closed availability, delivery fees, and minimum order settings from Firestore.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {storeOptions.map((store) => {
                const isSelected = store.shopId === activeShop.shopId;
                return (
                  <div
                    key={store.shopId}
                    className={`rounded-2xl border p-5 space-y-3 ${
                      isSelected ? 'border-green-600 bg-green-50/30' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">{store.storeName}</h3>
                        <p className="text-xs text-slate-500 mt-0.5">{store.area}</p>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          store.isOpen && store.acceptingOrders ? 'text-green-700' : 'text-red-600'
                        }`}
                      >
                        {store.isOpen && store.acceptingOrders ? 'Open' : 'Closed'}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1 font-mono tabular-nums">
                      <div>Delivery Fee: {store.deliveryFee === 0 ? 'Free' : formatRupees(store.deliveryFee)}</div>
                      <div>Free Delivery Above: {formatRupees(store.freeDeliveryAbove)}</div>
                      <div>Minimum Order: {formatRupees(store.minOrderAmount)}</div>
                    </div>

                    {store.announcement && (
                      <p className="text-xs text-green-800 bg-green-50 rounded-lg px-3 py-2">
                        {store.announcement}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSelectShop(store.shopId)}
                      className={`w-full rounded-xl py-2.5 text-xs font-semibold min-h-[40px] ${
                        isSelected
                          ? 'bg-green-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      {isSelected ? 'Currently Shopping Here' : 'Shop From This Store'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 3: LIVE CUSTOMER ORDER TRACKER */}
        {activeTab === 'orders' && firebaseUser && (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">My Orders (Real-Time Tracking)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Partner order acceptance, packing, dispatch, and delivery updates stream here automatically.
              </p>
            </div>

            {customerOrders.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-12 text-center">
                <ShoppingBag className="w-8 h-8 text-slate-400 mx-auto mb-2.5" />
                <h3 className="text-base font-bold text-slate-900">No orders placed yet</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Add groceries to your cart and checkout to track your delivery live.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {customerOrders.map((order) => {
                  const meta = STATUS_BADGE[order.status] || {
                    label: order.status,
                    tone: 'text-slate-700',
                  };
                  const canCancel = order.status === 'new' || order.status === 'pending';
                  return (
                    <article
                      key={order.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono font-bold text-slate-900">{order.orderNumber}</span>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className={`font-semibold ${meta.tone}`}>{meta.label}</span>
                            {order.shopName && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span className="text-xs text-slate-600">{order.shopName}</span>
                              </>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {order.createdAt.toLocaleDateString()} at{' '}
                              {order.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{order.paymentMethod}</span>
                            {order.customerId && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">Customer ID: {order.customerId}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="text-lg font-bold font-mono tabular-nums text-green-700">
                          {formatRupees(order.totalAmount)}
                        </div>
                      </div>

                      {order.items && order.items.length > 0 && (
                        <div className="divide-y divide-slate-100 text-xs">
                          {order.items.map((it, idx) => (
                            <div key={`${it.productId}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="text-slate-700">
                                {it.productName} × <span className="font-mono">{it.quantity}</span>
                              </span>
                              <span className="font-mono tabular-nums text-slate-900 font-semibold">
                                {formatRupees(it.price * it.quantity)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="text-xs text-slate-500 flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{order.deliveryAddress}</span>
                      </div>

                      {order.rejectionReason && (
                        <div className="text-xs text-red-700 bg-red-50 rounded-xl px-3 py-2">
                          <strong>Store Note:</strong> {order.rejectionReason}
                        </div>
                      )}

                      {canCancel && (
                        <div className="pt-2 flex justify-end">
                          <button
                            type="button"
                            disabled={cancellingOrderId === order.id}
                            onClick={() => handleCancelOrder(order)}
                            className="rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            {cancellingOrderId === order.id ? 'Cancelling...' : 'Cancel Order'}
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Mobile Bottom Nav (Shown After Customer Sign-In) */}
      {firebaseUser && (
        <nav
          aria-label="Mobile Storefront Navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 h-16"
        >
          <button
            type="button"
            onClick={() => setActiveTab('shop')}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              activeTab === 'shop' ? 'text-green-700' : 'text-slate-500'
            }`}
          >
            <ShoppingBag className="w-5 h-5" />
            Shop
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stores')}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              activeTab === 'stores' ? 'text-green-700' : 'text-slate-500'
            }`}
          >
            <Store className="w-5 h-5" />
            Stores
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
              activeTab === 'orders' ? 'text-green-700' : 'text-slate-500'
            }`}
          >
            <Truck className="w-5 h-5" />
            Orders ({customerOrders.length})
          </button>
          <button
            type="button"
            onClick={() => onOpenPartnerPortal('login')}
            className="flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-slate-500"
          >
            <Shield className="w-5 h-5" />
            Store Owner
          </button>
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="relative flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-green-700"
            aria-label="Open shopping cart"
          >
            <ShoppingCart className="w-5 h-5" />
            Cart ({cartStats.totalUnits})
          </button>
        </nav>
      )}

      {/* Cart & Checkout Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50">
          <div className="w-full max-w-md bg-white h-full overflow-y-auto p-6 border-l border-slate-200 shadow-2xl flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Your Kirana Cart</h2>
                  <p className="text-xs text-slate-500">
                    {activeShop.storeName} · Live rate &amp; stock synced
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
                  aria-label="Close cart"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {cart.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <ShoppingCart className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800">Your cart is empty</p>
                  <p className="text-xs text-slate-500">Add fresh groceries from the catalog to checkout.</p>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-100">
                    {cart.map((item) => (
                      <div key={item.productId} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {item.productName}
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {formatRupees(item.price)} / {item.unit}
                          </div>
                          {(!item.isAvailable || item.maxStock <= 0) && (
                            <div className="text-[11px] font-semibold text-red-600 mt-0.5">
                              Out of stock — remove to continue
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="inline-flex items-center rounded-lg border border-slate-200">
                            <button
                              type="button"
                              onClick={() => handleUpdateCartQty(item.productId, -1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-2 text-xs font-mono font-bold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={!item.isAvailable || item.quantity >= item.maxStock}
                              onClick={() => handleUpdateCartQty(item.productId, 1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveCartItem(item.productId)}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                            aria-label={`Remove ${item.productName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Bill Summary */}
                  <div className="rounded-xl bg-slate-50 p-4 space-y-2 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Items Subtotal</span>
                      <span className="font-mono tabular-nums">{formatRupees(cartStats.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Fee</span>
                      <span className="font-mono tabular-nums">
                        {cartStats.deliveryFee === 0 ? 'Free' : formatRupees(cartStats.deliveryFee)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-bold text-slate-900">
                      <span>Total Payable</span>
                      <span className="font-mono tabular-nums text-green-700">
                        {formatRupees(cartStats.grandTotal)}
                      </span>
                    </div>
                  </div>

                  {!firebaseUser ? (
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      className="w-full rounded-xl bg-green-600 py-3 text-sm font-semibold text-white hover:bg-green-700 min-h-[44px]"
                    >
                      Sign in with Google to Checkout
                    </button>
                  ) : (
                    <form onSubmit={handlePlaceOrder} className="space-y-3">
                      {checkoutError && (
                        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                          {checkoutError}
                        </div>
                      )}

                      {(!activeShop.isOpen || !activeShop.acceptingOrders) && (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                          {activeShop.storeName} is currently closed or paused. Checkout is disabled.
                        </div>
                      )}

                      {cartStats.belowMinOrder && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                          Minimum order is {formatRupees(activeShop.minOrderAmount)}. Add{' '}
                          {formatRupees(activeShop.minOrderAmount - cartStats.grandTotal)} more.
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                        <input
                          type="text"
                          required
                          value={custName}
                          onChange={(e) => setCustName(e.target.value)}
                          placeholder="Your full name"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-green-600 min-h-[42px]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
                        <input
                          type="tel"
                          required
                          value={custPhone}
                          onChange={(e) => setCustPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-green-600 min-h-[42px]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Address</label>
                        <textarea
                          rows={2}
                          required
                          value={custAddress}
                          onChange={(e) => setCustAddress(e.target.value)}
                          placeholder="House/Flat no, Street, Landmark"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-green-600"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {(['Cash on Delivery', 'UPI on Delivery'] as const).map((method) => (
                          <button
                            key={method}
                            type="button"
                            onClick={() => setPaymentMethod(method)}
                            className={`px-3 py-2 rounded-xl border text-xs font-semibold min-h-[40px] ${
                              paymentMethod === method
                                ? 'border-green-600 bg-green-50 text-green-800'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            {method}
                          </button>
                        ))}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Note (Optional)</label>
                        <input
                          type="text"
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder="Ring bell once, leave at gate..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-green-600 min-h-[40px]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={
                          placingOrder ||
                          !activeShop.isOpen ||
                          !activeShop.acceptingOrders ||
                          cartStats.belowMinOrder ||
                          cartStats.unavailableItems.length > 0
                        }
                        className="w-full rounded-xl bg-green-600 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50 min-h-[46px]"
                      >
                        {placingOrder ? 'Submitting Order...' : `Place Order · ${formatRupees(cartStats.grandTotal)}`}
                      </button>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
