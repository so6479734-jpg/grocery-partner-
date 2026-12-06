import React, { useEffect, useMemo, useState } from 'react';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowRight,
  Ban,
  Bell,
  Check,
  Eye,
  EyeOff,
  IndianRupee,
  KeyRound,
  Lock,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldOff,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authApi, type ApiError } from '../lib/api';
import { formatRupees } from '../lib/currency';
import {
  db,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { uploadProductPhoto } from '../lib/imageUpload';
import type {
  BlacklistedShop,
  Category,
  MarketPrice,
  NavTab,
  Order,
  OrderStatus,
  Product,
  Shop,
  StoreSettings,
} from '../types';

interface AdminControlViewProps {
  storeName: string;
  sessionToken: string;
  adminKeyVerified: boolean;
  hasAdminKeyConfigured: boolean;
  storeSettings: StoreSettings | null;
  shops: Shop[];
  blacklistedShops: BlacklistedShop[];
  isGlobalAdmin: boolean;
  products: Product[];
  marketPrices: Record<string, MarketPrice>;
  categories: Category[];
  orders: Order[];
  customersCount: number;
  loading: boolean;
  firebaseReady: boolean;
  firebaseUserUid: string | null;
  onAdminKeyVerified: () => void;
  onLockAdmin: () => void;
  onRequireFirebaseAuth: () => void;
  onNavigateTab: (tab: NavTab) => void;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;
}

type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock';

interface ProductDraft {
  price: string;
  stock: string;
  isAvailable: boolean;
}

export const AdminControlView: React.FC<AdminControlViewProps> = ({
  storeName,
  sessionToken,
  adminKeyVerified,
  hasAdminKeyConfigured,
  storeSettings,
  shops,
  blacklistedShops,
  isGlobalAdmin,
  products,
  marketPrices,
  categories,
  orders,
  customersCount,
  loading,
  firebaseReady,
  firebaseUserUid,
  onAdminKeyVerified,
  onLockAdmin,
  onRequireFirebaseAuth,
  onNavigateTab,
  onUpdateOrderStatus,
}) => {
  const [unlockKeyInput, setUnlockKeyInput] = useState('');
  const [showUnlockKey, setShowUnlockKey] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  // Whole-app store settings form state
  const [cfgStoreName, setCfgStoreName] = useState(storeSettings?.storeName || storeName || 'FRESH KIRANA Store');
  const [cfgStoreOpen, setCfgStoreOpen] = useState(storeSettings?.storeOpen ?? true);
  const [cfgAcceptingOrders, setCfgAcceptingOrders] = useState(storeSettings?.acceptingOrders ?? true);
  const [cfgDeliveryFee, setCfgDeliveryFee] = useState(String(storeSettings?.deliveryFee ?? 25));
  const [cfgFreeAbove, setCfgFreeAbove] = useState(String(storeSettings?.freeDeliveryAbove ?? 299));
  const [cfgMinOrder, setCfgMinOrder] = useState(String(storeSettings?.minOrderAmount ?? 99));
  const [cfgAutoHideOutOfStock, setCfgAutoHideOutOfStock] = useState(storeSettings?.autoHideOutOfStock ?? true);
  const [cfgOrderSound, setCfgOrderSound] = useState(storeSettings?.orderSoundEnabled ?? true);
  const [cfgAnnouncement, setCfgAnnouncement] = useState(storeSettings?.announcement ?? '');
  const [savingSettings, setSavingSettings] = useState(false);

  // Sync incoming Firestore storeSettings snapshot into editable controls
  useEffect(() => {
    if (!storeSettings) return;
    setCfgStoreName(storeSettings.storeName);
    setCfgStoreOpen(storeSettings.storeOpen);
    setCfgAcceptingOrders(storeSettings.acceptingOrders);
    setCfgDeliveryFee(String(storeSettings.deliveryFee));
    setCfgFreeAbove(String(storeSettings.freeDeliveryAbove));
    setCfgMinOrder(String(storeSettings.minOrderAmount));
    setCfgAutoHideOutOfStock(storeSettings.autoHideOutOfStock);
    setCfgOrderSound(storeSettings.orderSoundEnabled);
    setCfgAnnouncement(storeSettings.announcement || '');
  }, [storeSettings]);

  // Rate & stock grid state
  const [search, setSearch] = useState('');
  const [shopFilter, setShopFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [drafts, setDrafts] = useState<Record<string, ProductDraft>>({});
  const [bulkPercent, setBulkPercent] = useState('5');
  const [bulkFixedAmount, setBulkFixedAmount] = useState('10');
  const [savingBatch, setSavingBatch] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [busyShopId, setBusyShopId] = useState<string | null>(null);
  const [uploadingPhotoId, setUploadingPhotoId] = useState<string | null>(null);
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Shop Blacklist controls (Platform Owner)
  const [blacklistShopIdInput, setBlacklistShopIdInput] = useState('');
  const [blacklistReasonInput, setBlacklistReasonInput] = useState('');
  const [busyBlacklistShopId, setBusyBlacklistShopId] = useState<string | null>(null);

  // Inline Add / Delete Product controls
  const [showAddModal, setShowAddModal] = useState(false);
  const [newProdShopId, setNewProdShopId] = useState('main');
  const [newProdCatId, setNewProdCatId] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdUnit, setNewProdUnit] = useState('1 kg');
  const [newProdStock, setNewProdStock] = useState('25');
  const [newProdSku, setNewProdSku] = useState('');
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  const categoryIdSet = useMemo(
    () => new Set(categories.map((c) => c.id)),
    [categories]
  );

  const activeBlacklistedShops = useMemo(
    () => blacklistedShops.filter((b) => b.active),
    [blacklistedShops]
  );

  const blacklistedShopIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const b of activeBlacklistedShops) {
      set.add(b.shopId);
    }
    for (const s of shops) {
      if (s.isBlacklisted) set.add(s.shopId);
    }
    return set;
  }, [activeBlacklistedShops, shops]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (isGlobalAdmin && shopFilter !== 'all' && (p.shopId || 'main') !== shopFilter) return false;
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (stockFilter === 'in_stock' && p.stock <= 0) return false;
      if (stockFilter === 'low_stock' && (p.stock <= 0 || p.stock > 5)) return false;
      if (stockFilter === 'out_of_stock' && p.stock !== 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
      );
    });
  }, [products, isGlobalAdmin, shopFilter, categoryFilter, stockFilter, search]);

  const getDraft = (product: Product): ProductDraft => {
    return (
      drafts[product.id] ?? {
        price: product.price.toFixed(2),
        stock: String(product.stock),
        isAvailable: product.isAvailable,
      }
    );
  };

  const isProductModified = (product: Product): boolean => {
    const d = drafts[product.id];
    if (!d) return false;
    const nextPrice = Number(d.price);
    const nextStock = Math.max(0, Math.floor(Number(d.stock)));
    const effectiveAvail = nextStock > 0 ? d.isAvailable : false;
    return (
      (!Number.isNaN(nextPrice) && Number(nextPrice.toFixed(2)) !== Number(product.price.toFixed(2))) ||
      (!Number.isNaN(nextStock) && nextStock !== product.stock) ||
      effectiveAvail !== product.isAvailable
    );
  };

  const modifiedProducts = useMemo(
    () => products.filter((p) => isProductModified(p)),
    [products, drafts]
  );

  const pendingOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isGlobalAdmin && shopFilter !== 'all' && (o.shopId || 'main') !== shopFilter) {
          return false;
        }
        return o.status === 'new' || o.status === 'pending';
      }),
    [orders, isGlobalAdmin, shopFilter]
  );

  const activeFulfillmentOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isGlobalAdmin && shopFilter !== 'all' && (o.shopId || 'main') !== shopFilter) {
          return false;
        }
        return (
          o.status === 'accepted' ||
          o.status === 'preparing' ||
          o.status === 'ready_for_delivery' ||
          o.status === 'out_for_delivery'
        );
      }),
    [orders, isGlobalAdmin, shopFilter]
  );

  const outOfStockCount = useMemo(
    () => products.filter((p) => p.stock === 0).length,
    [products]
  );

  const lowStockCount = useMemo(
    () => products.filter((p) => p.stock > 0 && p.stock <= 5).length,
    [products]
  );

  const updateProductDraft = (product: Product, patch: Partial<ProductDraft>) => {
    const base = getDraft(product);
    const next: ProductDraft = { ...base, ...patch };
    if (patch.stock !== undefined) {
      const parsedStock = Math.floor(Number(patch.stock));
      if (!Number.isNaN(parsedStock)) {
        if (parsedStock <= 0) {
          next.isAvailable = false;
        } else if (Number(base.stock) === 0 && parsedStock > 0) {
          next.isAvailable = true;
        }
      }
    }
    setDrafts((prev) => ({ ...prev, [product.id]: next }));
  };

  const handleSaveStoreSettings = async (
    overrides?: Partial<{
      storeOpen: boolean;
      acceptingOrders: boolean;
      autoHideOutOfStock: boolean;
      orderSoundEnabled: boolean;
    }>
  ) => {
    if (isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      onRequireFirebaseAuth();
      return;
    }

    const cleanName = cfgStoreName.trim().slice(0, 120);
    if (cleanName.length < 2) {
      setFeedback({ type: 'error', text: 'Store name must be at least 2 characters.' });
      return;
    }

    const deliveryFee = Number(cfgDeliveryFee);
    const freeDeliveryAbove = Number(cfgFreeAbove);
    const minOrderAmount = Number(cfgMinOrder);
    if (
      Number.isNaN(deliveryFee) ||
      deliveryFee < 0 ||
      deliveryFee > 10000 ||
      Number.isNaN(freeDeliveryAbove) ||
      freeDeliveryAbove < 0 ||
      freeDeliveryAbove > 100000 ||
      Number.isNaN(minOrderAmount) ||
      minOrderAmount < 0 ||
      minOrderAmount > 100000
    ) {
      setFeedback({ type: 'error', text: 'Please enter valid non-negative delivery fee and order thresholds.' });
      return;
    }

    const nextOpen = overrides?.storeOpen ?? cfgStoreOpen;
    const nextAccepting = overrides?.acceptingOrders ?? cfgAcceptingOrders;
    const nextAutoHide = overrides?.autoHideOutOfStock ?? cfgAutoHideOutOfStock;
    const nextSound = overrides?.orderSoundEnabled ?? cfgOrderSound;

    setSavingSettings(true);
    setFeedback(null);
    const path = 'storeSettings/main';
    const ref = doc(db, 'storeSettings', 'main');

    const updatePayload: Record<string, unknown> = {
      storeName: cleanName,
      storeOpen: nextOpen,
      acceptingOrders: nextAccepting,
      deliveryFee: Number(deliveryFee.toFixed(2)),
      freeDeliveryAbove: Number(freeDeliveryAbove.toFixed(2)),
      minOrderAmount: Number(minOrderAmount.toFixed(2)),
      autoHideOutOfStock: nextAutoHide,
      orderSoundEnabled: nextSound,
      updatedBy: firebaseUserUid,
      updatedAt: serverTimestamp(),
    };
    const trimmedAnnouncement = cfgAnnouncement.trim().slice(0, 300);
    if (trimmedAnnouncement) {
      updatePayload.announcement = trimmedAnnouncement;
    } else if (storeSettings) {
      updatePayload.announcement = '';
    }

    try {
      if (storeSettings) {
        await updateDoc(ref, updatePayload).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        await setDoc(ref, {
          ...updatePayload,
          createdAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      }

      // Also sync primary shop document (/shops/main) when Global Admin updates whole-app controls
      if (isGlobalAdmin) {
        const mainShopExisting = shops.find((s) => s.shopId === 'main');
        const mainShopRef = doc(db, 'shops', 'main');
        if (mainShopExisting) {
          await updateDoc(mainShopRef, {
            storeName: cleanName,
            isOpen: nextOpen,
            acceptingOrders: nextAccepting,
            deliveryFee: Number(deliveryFee.toFixed(2)),
            freeDeliveryAbove: Number(freeDeliveryAbove.toFixed(2)),
            minOrderAmount: Number(minOrderAmount.toFixed(2)),
            autoHideOutOfStock: nextAutoHide,
            orderSoundEnabled: nextSound,
            announcement: trimmedAnnouncement,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } else {
          await setDoc(mainShopRef, {
            shopId: 'main',
            ownerUid: firebaseUserUid,
            storeName: cleanName,
            area: 'Primary Kirana Store',
            isOpen: nextOpen,
            acceptingOrders: nextAccepting,
            isActive: true,
            deliveryFee: Number(deliveryFee.toFixed(2)),
            freeDeliveryAbove: Number(freeDeliveryAbove.toFixed(2)),
            minOrderAmount: Number(minOrderAmount.toFixed(2)),
            autoHideOutOfStock: nextAutoHide,
            orderSoundEnabled: nextSound,
            announcement: trimmedAnnouncement,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      setFeedback({
        type: 'success',
        text: 'Whole-app store controls saved and synced with Customer App.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save store settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleShopStatus = async (
    shop: Shop,
    field: 'isOpen' | 'acceptingOrders' | 'isActive'
  ) => {
    if (isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    setBusyShopId(shop.shopId);
    setFeedback(null);
    const nextVal = !shop[field];
    try {
      await updateDoc(doc(db, 'shops', shop.shopId), {
        [field]: nextVal,
        updatedAt: serverTimestamp(),
      });
      setFeedback({
        type: 'success',
        text: `${shop.storeName} (${shop.shopId}) ${field} updated in Customer Checkout.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update shop status.',
      });
    } finally {
      setBusyShopId(null);
    }
  };

  const applyBlacklistMutation = async (
    rawShopId: string,
    shouldBlacklist: boolean,
    reasonText?: string
  ) => {
    if (!firebaseReady || !firebaseUserUid) {
      onRequireFirebaseAuth();
      return false;
    }
    if (!isGlobalAdmin) {
      setFeedback({
        type: 'error',
        text: 'Only Admin can blacklist or unblacklist a shopId.',
      });
      return false;
    }

    const cleanShopId = rawShopId.trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanShopId)) {
      setFeedback({
        type: 'error',
        text: 'Shop ID must be 2–64 characters using letters, numbers, hyphens, or underscores.',
      });
      return false;
    }
    if (shouldBlacklist && cleanShopId === 'main') {
      setFeedback({
        type: 'error',
        text: 'Primary platform storefront "main" cannot be blacklisted. Use Store Status CLOSED instead.',
      });
      return false;
    }

    const cleanReason = (reasonText || '').trim().slice(0, 300);
    setBusyBlacklistShopId(cleanShopId);
    setFeedback(null);

    try {
      const batch = writeBatch(db);
      const blRef = doc(db, 'blacklisted_shops', cleanShopId);
      const existingBlacklistDoc = blacklistedShops.find((b) => b.shopId === cleanShopId);

      if (existingBlacklistDoc) {
        const blPatch: Record<string, unknown> = {
          active: shouldBlacklist,
          blacklistedBy: firebaseUserUid,
          updatedAt: serverTimestamp(),
        };
        if (cleanReason) {
          blPatch.reason = cleanReason;
        } else if (!shouldBlacklist) {
          blPatch.reason = 'Restored by Admin';
        }
        batch.update(blRef, blPatch);
      } else {
        const blCreate: Record<string, unknown> = {
          shopId: cleanShopId,
          active: shouldBlacklist,
          blacklistedBy: firebaseUserUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanReason) {
          blCreate.reason = cleanReason;
        }
        batch.set(blRef, blCreate);
      }

      const existingShopDoc = shops.find((s) => s.shopId === cleanShopId);
      if (existingShopDoc) {
        const shopPatch: Record<string, unknown> = {
          isBlacklisted: shouldBlacklist,
          updatedAt: serverTimestamp(),
        };
        if (shouldBlacklist) {
          shopPatch.isActive = false;
          shopPatch.isOpen = false;
          shopPatch.acceptingOrders = false;
        } else {
          shopPatch.isActive = true;
        }
        batch.update(doc(db, 'shops', cleanShopId), shopPatch);
      }

      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.WRITE, `blacklisted_shops/${cleanShopId}`)
      );

      setFeedback({
        type: 'success',
        text: shouldBlacklist
          ? `Shop ID "${cleanShopId}" is now BLACKLISTED. Partner access and customer orders for this shop are blocked immediately.`
          : `Shop ID "${cleanShopId}" has been unblacklisted and restored.`,
      });
      return true;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Failed to ${shouldBlacklist ? 'blacklist' : 'restore'} shopId "${cleanShopId}": ${formatFirestoreErrorMessage(
          err,
          'Permission denied or invalid shopId.'
        )}`,
      });
      return false;
    } finally {
      setBusyBlacklistShopId(null);
    }
  };

  const handleSubmitBlacklistForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await applyBlacklistMutation(blacklistShopIdInput, true, blacklistReasonInput);
    if (ok) {
      setBlacklistShopIdInput('');
      setBlacklistReasonInput('');
    }
  };

  const handleOpenAddProductModal = () => {
    const defaultCat =
      (categoryFilter !== 'all' ? categoryFilter : categories[0]?.id) || '';
    const defaultShop =
      isGlobalAdmin && shopFilter !== 'all' ? shopFilter : 'main';
    setNewProdShopId(defaultShop);
    setNewProdCatId(defaultCat);
    setNewProdName('');
    setNewProdPrice('');
    setNewProdUnit('1 kg');
    setNewProdStock('25');
    setNewProdSku('');
    setShowAddModal(true);
  };

  const handleCreateQuickProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      onRequireFirebaseAuth();
      return;
    }
    const cleanName = newProdName.trim();
    const cleanUnit = newProdUnit.trim() || '1 unit';
    const parsedPrice = Number(newProdPrice);
    const parsedStock = Math.max(0, Math.floor(Number(newProdStock)));
    const cat = categories.find((c) => c.id === newProdCatId);

    if (cleanName.length < 2) {
      setFeedback({ type: 'error', text: 'Product name must be at least 2 characters.' });
      return;
    }
    if (!cat) {
      setFeedback({ type: 'error', text: 'Select a valid category before adding a product.' });
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0 || parsedPrice > 1000000) {
      setFeedback({ type: 'error', text: 'Enter a valid non-negative price in ₹.' });
      return;
    }
    if (Number.isNaN(parsedStock) || parsedStock < 0 || parsedStock > 1000000) {
      setFeedback({ type: 'error', text: 'Enter a valid non-negative stock quantity.' });
      return;
    }

    const targetShopId = isGlobalAdmin ? newProdShopId.trim() || 'main' : 'main';
    const targetShop = shops.find((s) => s.shopId === targetShopId);
    const cleanPrice = Number(parsedPrice.toFixed(2));
    const slugPart = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const newId = `prod_${slugPart || 'item'}_${Date.now().toString(36)}`;

    setCreatingProduct(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      const productPayload: Record<string, unknown> = {
        shopId: targetShopId,
        shopOwnerUid: targetShop?.ownerUid || firebaseUserUid,
        name: cleanName.slice(0, 120),
        categoryId: cat.id,
        categoryName: cat.name.slice(0, 80),
        price: cleanPrice,
        unit: cleanUnit.slice(0, 40),
        stock: parsedStock,
        isAvailable: parsedStock > 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (newProdSku.trim()) {
        productPayload.sku = newProdSku.trim().slice(0, 64);
      }

      batch.set(doc(db, 'products', newId), productPayload);
      batch.set(doc(db, 'market_prices', newId), {
        productId: newId,
        shopId: targetShopId,
        shopOwnerUid: targetShop?.ownerUid || firebaseUserUid,
        productName: cleanName.slice(0, 120),
        unit: cleanUnit.slice(0, 40),
        price: cleanPrice,
        currency: 'INR',
        isActive: true,
        updatedBy: firebaseUserUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.CREATE, `products/${newId}`)
      );

      setShowAddModal(false);
      setFeedback({
        type: 'success',
        text: `Added "${cleanName}" (${formatRupees(cleanPrice)}, Stock ${parsedStock}) to shop "${targetShopId}" and synced to Customer App.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Unable to add product: ${formatFirestoreErrorMessage(err, 'Failed to create product.')}`,
      });
    } finally {
      setCreatingProduct(false);
    }
  };

  const handleDeleteQuickProduct = async (product: Product) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      onRequireFirebaseAuth();
      return;
    }
    setDeletingProductId(product.id);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'products', product.id));
      if (marketPrices[product.id]) {
        batch.delete(doc(db, 'market_prices', product.id));
      }
      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.DELETE, `products/${product.id}`)
      );
      setConfirmDeleteId(null);
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      setFeedback({
        type: 'success',
        text: `Removed "${product.name}" from catalog and live Customer Storefront.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Unable to remove "${product.name}": ${formatFirestoreErrorMessage(
          err,
          'Delete failed.'
        )}`,
      });
    } finally {
      setDeletingProductId(null);
    }
  };

  const handleSaveSingleProduct = async (product: Product) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      setFeedback({
        type: 'error',
        text: 'Connect your verified Google Firebase account before saving price or stock updates.',
      });
      onRequireFirebaseAuth();
      return;
    }
    if (!product.categoryId || !categoryIdSet.has(product.categoryId)) {
      setFeedback({
        type: 'error',
        text: `Cannot update "${product.name}": its category (${product.categoryName || product.categoryId || 'missing'}) does not exist in Firestore Categories. Open Products to assign an active category first.`,
      });
      return;
    }
    const d = getDraft(product);
    const parsedPrice = Number(d.price);
    const parsedStock = Math.floor(Number(d.stock));

    if (Number.isNaN(parsedPrice) || parsedPrice < 0 || parsedPrice > 1000000) {
      setFeedback({ type: 'error', text: `Invalid rate for ${product.name}.` });
      return;
    }
    if (Number.isNaN(parsedStock) || parsedStock < 0 || parsedStock > 1000000) {
      setFeedback({ type: 'error', text: `Invalid stock for ${product.name}.` });
      return;
    }

    const cleanPrice = Number(parsedPrice.toFixed(2));
    const prevPrice = Number(product.price.toFixed(2));
    const priceChanged = cleanPrice !== prevPrice;
    const stockChanged = parsedStock !== product.stock;
    const nextAvail = parsedStock > 0 ? d.isAvailable : false;
    const availChanged = nextAvail !== product.isAvailable;

    if (!priceChanged && !stockChanged && !availChanged) {
      return;
    }

    const patchPayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (priceChanged) patchPayload.price = cleanPrice;
    if (stockChanged) patchPayload.stock = parsedStock;
    if (availChanged) patchPayload.isAvailable = nextAvail;

    const path = `products/${product.id}`;

    setBusyProductId(product.id);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'products', product.id), patchPayload);

      if (priceChanged || !marketPrices[product.id]) {
        const mpRef = doc(db, 'market_prices', product.id);
        if (marketPrices[product.id]) {
          const mpUpdate: Record<string, unknown> = {
            productName: product.name.slice(0, 120),
            unit: (product.unit || '1 unit').slice(0, 40),
            price: cleanPrice,
            currency: 'INR',
            isActive: true,
            updatedBy: firebaseUserUid,
            updatedAt: serverTimestamp(),
          };
          if (priceChanged) mpUpdate.previousPrice = prevPrice;
          batch.update(mpRef, mpUpdate);
        } else {
          const mpCreate: Record<string, unknown> = {
            productId: product.id,
            productName: product.name.slice(0, 120),
            unit: (product.unit || '1 unit').slice(0, 40),
            price: cleanPrice,
            currency: 'INR',
            isActive: true,
            updatedBy: firebaseUserUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (product.shopId) mpCreate.shopId = product.shopId;
          if (product.shopOwnerUid) mpCreate.shopOwnerUid = product.shopOwnerUid;
          if (priceChanged) mpCreate.previousPrice = prevPrice;
          batch.set(mpRef, mpCreate);
        }
      }

      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, path)
      );

      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      setFeedback({
        type: 'success',
        text: `Updated ${product.name}: ${formatRupees(cleanPrice)} · Stock ${stockChanged ? parsedStock : product.stock}${
          (stockChanged ? parsedStock : product.stock) === 0 ? ' (Out of Stock)' : ''
        }.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Price/stock update failed for ${product.name}: ${formatFirestoreErrorMessage(
          err,
          'Unable to save product rate/stock.'
        )}`,
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleQuickProductPhotoUpload = async (product: Product, file: File) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    setUploadingPhotoId(product.id);
    setFeedback(null);
    const path = `products/${product.id}`;
    try {
      const uploaded = await uploadProductPhoto(file, 'products', sessionToken);
      await updateDoc(doc(db, 'products', product.id), {
        imageUrl: uploaded.url.slice(0, 1500),
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));

      setFeedback({
        type: 'success',
        text: `Uploaded new photo for ${product.name} (${(uploaded.sizeBytes / (1024 * 1024)).toFixed(2)} MB) and synced with Customer App.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Unable to upload photo for ${product.name}.`,
      });
    } finally {
      setUploadingPhotoId(null);
    }
  };

  const handleSaveAllModified = async () => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      setFeedback({
        type: 'error',
        text: 'Connect your verified Google Firebase account before saving price or stock updates.',
      });
      onRequireFirebaseAuth();
      return;
    }
    if (modifiedProducts.length === 0) return;

    const missingCatProducts = modifiedProducts.filter(
      (p) => !p.categoryId || !categoryIdSet.has(p.categoryId)
    );
    if (missingCatProducts.length > 0) {
      const sample = missingCatProducts
        .slice(0, 3)
        .map((p) => p.name)
        .join(', ');
      setFeedback({
        type: 'error',
        text: `Cannot publish updates: ${missingCatProducts.length} product(s) have a missing category in Firestore (${sample}${
          missingCatProducts.length > 3 ? '...' : ''
        }). Assign active categories in Products first.`,
      });
      return;
    }

    for (const p of modifiedProducts) {
      const d = getDraft(p);
      const parsedPrice = Number(d.price);
      const parsedStock = Math.floor(Number(d.stock));
      if (Number.isNaN(parsedPrice) || parsedPrice < 0 || parsedPrice > 1000000) {
        setFeedback({ type: 'error', text: `Invalid rate entered for ${p.name}.` });
        return;
      }
      if (Number.isNaN(parsedStock) || parsedStock < 0 || parsedStock > 1000000) {
        setFeedback({ type: 'error', text: `Invalid stock entered for ${p.name}.` });
        return;
      }
    }

    setSavingBatch(true);
    setFeedback(null);
    try {
      for (let i = 0; i < modifiedProducts.length; i += 200) {
        const chunk = modifiedProducts.slice(i, i + 200);
        const batch = writeBatch(db);
        for (const p of chunk) {
          const d = getDraft(p);
          const cleanPrice = Number(Number(d.price).toFixed(2));
          const prevPrice = Number(p.price.toFixed(2));
          const priceChanged = cleanPrice !== prevPrice;
          const cleanStock = Math.max(0, Math.floor(Number(d.stock)));
          const nextAvail = cleanStock > 0 ? d.isAvailable : false;

          const patchPayload: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (priceChanged) patchPayload.price = cleanPrice;
          if (cleanStock !== p.stock) patchPayload.stock = cleanStock;
          if (nextAvail !== p.isAvailable) patchPayload.isAvailable = nextAvail;

          batch.update(doc(db, 'products', p.id), patchPayload);

          if (priceChanged || !marketPrices[p.id]) {
            const mpRef = doc(db, 'market_prices', p.id);
            if (marketPrices[p.id]) {
              const mpUpdate: Record<string, unknown> = {
                productName: p.name.slice(0, 120),
                unit: (p.unit || '1 unit').slice(0, 40),
                price: cleanPrice,
                currency: 'INR',
                isActive: true,
                updatedBy: firebaseUserUid,
                updatedAt: serverTimestamp(),
              };
              if (priceChanged) mpUpdate.previousPrice = prevPrice;
              batch.update(mpRef, mpUpdate);
            } else {
              const mpCreate: Record<string, unknown> = {
                productId: p.id,
                productName: p.name.slice(0, 120),
                unit: (p.unit || '1 unit').slice(0, 40),
                price: cleanPrice,
                currency: 'INR',
                isActive: true,
                updatedBy: firebaseUserUid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              };
              if (p.shopId) mpCreate.shopId = p.shopId;
              if (p.shopOwnerUid) mpCreate.shopOwnerUid = p.shopOwnerUid;
              if (priceChanged) mpCreate.previousPrice = prevPrice;
              batch.set(mpRef, mpCreate);
            }
          }
        }
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, 'products')
        );
      }
      const updatedCount = modifiedProducts.length;
      setDrafts({});
      setFeedback({
        type: 'success',
        text: `Synced ${updatedCount} rate & stock update${updatedCount === 1 ? '' : 's'} to Firestore and Customer App.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Batch update failed: ${formatFirestoreErrorMessage(
          err,
          'Batch rate/stock save failed.'
        )}`,
      });
    } finally {
      setSavingBatch(false);
    }
  };

  const applyBulkPricePercent = (direction: 1 | -1) => {
    const pct = Number(bulkPercent);
    if (Number.isNaN(pct) || pct <= 0 || pct > 100) {
      setFeedback({ type: 'error', text: 'Enter a bulk percentage between 1 and 100.' });
      return;
    }
    const factor = 1 + (direction * pct) / 100;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        const current = next[p.id] ?? {
          price: p.price.toFixed(2),
          stock: String(p.stock),
          isAvailable: p.isAvailable,
        };
        const curNum = Number(current.price);
        const adjusted = Math.max(0, (Number.isNaN(curNum) ? p.price : curNum) * factor);
        next[p.id] = { ...current, price: adjusted.toFixed(2) };
      }
      return next;
    });
    setFeedback({
      type: 'success',
      text: `Staged ${direction > 0 ? '+' : '-'}${pct}% rate change for ${filteredProducts.length} filtered items. Click "Save All Changes" to publish.`,
    });
  };

  const applyBulkPriceFixed = (direction: 1 | -1) => {
    const amt = Number(bulkFixedAmount);
    if (Number.isNaN(amt) || amt <= 0 || amt > 50000) {
      setFeedback({ type: 'error', text: 'Enter a fixed rate amount between ₹1 and ₹50,000.' });
      return;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        const current = next[p.id] ?? {
          price: p.price.toFixed(2),
          stock: String(p.stock),
          isAvailable: p.isAvailable,
        };
        const curNum = Number(current.price);
        const adjusted = Math.max(0, (Number.isNaN(curNum) ? p.price : curNum) + direction * amt);
        next[p.id] = { ...current, price: adjusted.toFixed(2) };
      }
      return next;
    });
    setFeedback({
      type: 'success',
      text: `Staged ${direction > 0 ? '+' : '-'}₹${amt} rate change across ${filteredProducts.length} filtered items. Click "Save All Changes" to publish.`,
    });
  };

  const applyBulkRestock = (mode: 'add10' | 'sub10' | 'zero' | 'restock25') => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        const current = next[p.id] ?? {
          price: p.price.toFixed(2),
          stock: String(p.stock),
          isAvailable: p.isAvailable,
        };
        const curStock = Math.max(0, Math.floor(Number(current.stock) || 0));
        let newStock = curStock;
        if (mode === 'add10') newStock = curStock + 10;
        else if (mode === 'sub10') newStock = Math.max(0, curStock - 10);
        else if (mode === 'zero') newStock = 0;
        else if (mode === 'restock25') newStock = curStock === 0 ? 25 : curStock;
        next[p.id] = {
          ...current,
          stock: String(newStock),
          isAvailable: newStock > 0,
        };
      }
      return next;
    });
    const modeMsg =
      mode === 'add10'
        ? `Staged +10 stock across ${filteredProducts.length} filtered items.`
        : mode === 'sub10'
          ? `Staged -10 stock across ${filteredProducts.length} filtered items.`
          : mode === 'zero'
            ? `Staged 0 stock (Out of Stock) across ${filteredProducts.length} filtered items.`
            : `Restocked out-of-stock items to 25 units.`;
    setFeedback({
      type: 'success',
      text: `${modeMsg} Click "Save All Changes" to publish.`,
    });
  };

  const handleToggleCategoryActive = async (category: Category) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    setBusyCategoryId(category.id);
    setFeedback(null);
    const path = `categories/${category.id}`;
    try {
      await updateDoc(doc(db, 'categories', category.id), {
        isActive: !category.isActive,
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));
      setFeedback({
        type: 'success',
        text: `Category "${category.name}" is now ${!category.isActive ? 'Visible' : 'Hidden'} in Customer App.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update category.',
      });
    } finally {
      setBusyCategoryId(null);
    }
  };

  const handleQuickOrderAction = async (orderId: string, status: OrderStatus) => {
    if (isGlobalAdmin) return;
    setBusyOrderId(orderId);
    try {
      await onUpdateOrderStatus(orderId, status);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleUnlockWithAdminKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    setUnlocking(true);
    try {
      await authApi.verifyAdminKey(sessionToken, unlockKeyInput);
      setUnlockKeyInput('');
      onAdminKeyVerified();
    } catch (err) {
      setUnlockError((err as ApiError).message || 'Invalid Special Admin Key.');
    } finally {
      setUnlocking(false);
    }
  };

  if (!adminKeyVerified) {
    return (
      <div className="max-w-md mx-auto rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-8 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] animate-subtle-enter">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700 shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 font-display">Admin Access Verification</h2>
            <p className="text-xs text-slate-500">
              Enter your Special Admin Key to control orders, rates, stock, and store settings.
            </p>
          </div>
        </div>

        {!hasAdminKeyConfigured && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
            <p>
              <strong>Special Admin Key Not Set:</strong> Set your secret Admin Key in{' '}
              <strong>Profile → Special Admin Key</strong> (or configure <code className="font-mono">ADMIN_MASTER_KEY</code> on the server) first.
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab('profile')}
              className="inline-flex items-center gap-1 font-semibold text-amber-950 underline"
            >
              Open Profile to Set Special Admin Key
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {unlockError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {unlockError}
          </div>
        )}

        <form onSubmit={handleUnlockWithAdminKey} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="gate-special-admin-key">
              Special Admin Key (Khass Admin Key)
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="gate-special-admin-key"
                type={showUnlockKey ? 'text' : 'password'}
                required
                value={unlockKeyInput}
                onChange={(e) => setUnlockKeyInput(e.target.value)}
                placeholder="Enter Special Admin Key"
                className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
              />
              <button
                type="button"
                onClick={() => setShowUnlockKey((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                aria-label={showUnlockKey ? 'Hide Special Admin Key' : 'Show Special Admin Key'}
              >
                {showUnlockKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={unlocking || !unlockKeyInput.trim()}
            className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 min-h-[44px]"
          >
            {unlocking ? 'Verifying Admin Key...' : 'Unlock Admin Control Center'}
          </button>
        </form>
      </div>
    );
  }

  if (!firebaseReady) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center max-w-2xl mx-auto space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] animate-subtle-enter">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 font-display">Admin Verification Required</h2>
        <p className="text-xs text-slate-600 leading-relaxed max-w-md mx-auto">
          Only verified Admin accounts in Firestore can access whole-app controls, change product rates, or update stock across the Partner and Customer apps.
        </p>
        <button
          type="button"
          onClick={onRequireFirebaseAuth}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors min-h-[42px]"
        >
          <Shield className="w-4 h-4" />
          Connect Authorized Admin Account
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-subtle-enter">
      {/* Header Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 font-display tracking-tight">
            {isGlobalAdmin
              ? 'Admin · Rates, Stock & Shop Blacklist'
              : 'Partner Oversight (Rates & Stock Managed by Admin)'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isGlobalAdmin
              ? `Monitor ${shops.length} shop(s), change rates, add/remove stock, and blacklist shops. Order requests & acceptance belong exclusively to each Shop Owner.`
              : 'Control your shop availability and orders in Orders & Profile. Product rates and stock are managed exclusively by Admin.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('orders')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors min-h-[40px] whitespace-nowrap"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
            Orders ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('products')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors min-h-[40px] whitespace-nowrap"
          >
            <Package className="w-3.5 h-3.5 text-emerald-600" />
            Full Catalog ({products.length})
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('customers')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors min-h-[40px] whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5 text-emerald-600" />
            Customers ({customersCount})
          </button>
          <button
            type="button"
            onClick={onLockAdmin}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors min-h-[40px] whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5" />
            Lock Admin
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 opacity-70 hover:opacity-100"
            aria-label="Dismiss feedback"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick Operational KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {isGlobalAdmin ? (
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors">
            <div className="text-xs font-medium text-slate-500">Registered Shops</div>
            <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900">
              {shops.length} shop{shops.length === 1 ? '' : 's'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {activeBlacklistedShops.length} blacklisted
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors">
            <div className="text-xs font-medium text-slate-500">Store Availability</div>
            <div className={`mt-1.5 text-lg font-bold font-display ${cfgStoreOpen ? 'text-emerald-700' : 'text-red-600'}`}>
              {cfgStoreOpen ? 'Open for Customers' : 'Store Closed'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {cfgAcceptingOrders ? 'Accepting orders' : 'Orders paused'}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors">
          <div className="text-xs font-medium text-slate-500">Pending / Active Orders</div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900">
            {pendingOrders.length} waiting · {activeFulfillmentOrders.length} active
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {isGlobalAdmin ? 'View-only live order monitor' : 'Real-time order queue'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors">
          <div className="text-xs font-medium text-slate-500">Stock Health</div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900">
            <span className={outOfStockCount > 0 ? 'text-red-600' : 'text-emerald-700'}>
              {outOfStockCount} Out
            </span>
            <span className="text-slate-300 mx-1.5">·</span>
            <span className={lowStockCount > 0 ? 'text-amber-700' : 'text-slate-700'}>
              {lowStockCount} Low
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{products.length} total kirana SKUs</div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors">
          <div className="text-xs font-medium text-slate-500">
            {isGlobalAdmin ? 'Unsaved Rate / Stock Edits' : 'Catalog Access'}
          </div>
          <div
            className={`mt-1.5 text-lg font-bold font-mono tabular-nums ${
              isGlobalAdmin && modifiedProducts.length > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {isGlobalAdmin
              ? `${modifiedProducts.length} item${modifiedProducts.length === 1 ? '' : 's'}`
              : 'View Only'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {isGlobalAdmin ? 'Admin rate & stock control' : 'Managed by Admin'}
          </div>
        </div>
      </div>

      {/* SECTION 1: Whole-App Store & Checkout Controls (Hidden in Global Admin View-Only Oversight) */}
      {!isGlobalAdmin && (
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 font-display">Whole-App Store Controls</h3>
              <p className="text-xs text-slate-500">
                Changes saved here sync live to <code className="font-mono">storeSettings/main</code> for both Partner & Customer apps.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingSettings}
            onClick={() => handleSaveStoreSettings()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-60 min-h-[40px] whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {savingSettings ? 'Saving Controls...' : 'Save Whole-App Controls'}
          </button>
        </div>

        {/* Instant Toggle Switches */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => {
              const next = !cfgStoreOpen;
              setCfgStoreOpen(next);
              handleSaveStoreSettings({ storeOpen: next });
            }}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              cfgStoreOpen
                ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50'
                : 'border-red-200 bg-red-50/70 hover:bg-red-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Store Status</span>
              <span
                className={`text-xs font-semibold ${
                  cfgStoreOpen ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {cfgStoreOpen ? 'OPEN' : 'CLOSED'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              {cfgStoreOpen ? 'Customers can browse & shop' : 'Customer checkout locked'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !cfgAcceptingOrders;
              setCfgAcceptingOrders(next);
              handleSaveStoreSettings({ acceptingOrders: next });
            }}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              cfgAcceptingOrders
                ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50'
                : 'border-amber-200 bg-amber-50/70 hover:bg-amber-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Incoming Orders</span>
              <span
                className={`text-xs font-semibold ${
                  cfgAcceptingOrders ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {cfgAcceptingOrders ? 'ACTIVE' : 'PAUSED'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              {cfgAcceptingOrders ? 'Accepting new customer orders' : 'Temporarily paused'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !cfgAutoHideOutOfStock;
              setCfgAutoHideOutOfStock(next);
              handleSaveStoreSettings({ autoHideOutOfStock: next });
            }}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              cfgAutoHideOutOfStock
                ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Zero-Stock Guard</span>
              <span className="text-xs font-semibold text-slate-800">
                {cfgAutoHideOutOfStock ? 'AUTO HIDE' : 'MANUAL'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Mark items Out of Stock at 0 qty
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !cfgOrderSound;
              setCfgOrderSound(next);
              handleSaveStoreSettings({ orderSoundEnabled: next });
            }}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              cfgOrderSound
                ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                {cfgOrderSound ? <Volume2 className="w-3.5 h-3.5 text-emerald-700" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
                Order Alert Sound
              </span>
              <span className="text-xs font-semibold text-slate-800">
                {cfgOrderSound ? 'ON' : 'MUTED'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Play chime on incoming order
            </p>
          </button>
        </div>

        {/* Store Pricing Rules & Customer Notice */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Store Display Name</label>
            <input
              type="text"
              value={cfgStoreName}
              onChange={(e) => setCfgStoreName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Fee (₹)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={cfgDeliveryFee}
              onChange={(e) => setCfgDeliveryFee(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Free Delivery Above (₹)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={cfgFreeAbove}
              onChange={(e) => setCfgFreeAbove(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Min Order Amount (₹)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={cfgMinOrder}
              onChange={(e) => setCfgMinOrder(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Customer App Banner Notice (optional)
          </label>
          <input
            type="text"
            maxLength={300}
            value={cfgAnnouncement}
            onChange={(e) => setCfgAnnouncement(e.target.value)}
            placeholder="e.g., FRESH KIRANA delivery in 30 mins · Free delivery above ₹299"
            className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
          />
        </div>
      </section>
      )}

      {/* SECTION 1B: Multi-Shop Partner Registry & shopId Blacklist (Platform Admin) */}
      {isGlobalAdmin && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-red-50 border border-red-200/70 flex items-center justify-center text-red-600 shrink-0">
                <ShieldAlert className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Partner Shops ({shops.length}) &amp; Shop ID Blacklist
                </h3>
                <p className="text-xs text-slate-500">
                  Admin authority across registered shops. Blacklisting a <code className="font-mono">shopId</code> immediately blocks partner operations and customer orders.
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-semibold text-red-700 bg-red-50 border border-red-200/80 px-2.5 py-1 rounded-lg self-start sm:self-center">
              {activeBlacklistedShops.length} Blacklisted
            </span>
          </div>

          {/* Blacklist Any shopId Form */}
          <form
            onSubmit={handleSubmitBlacklistForm}
            className="rounded-xl border border-red-200/90 bg-red-50/40 p-4 space-y-3"
          >
            <div className="text-xs font-bold text-red-900 flex items-center gap-1.5">
              <Ban className="w-3.5 h-3.5 text-red-600" />
              Blacklist Any Shop ID (Immediate Enforcement)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={blacklistShopIdInput}
                onChange={(e) => setBlacklistShopIdInput(e.target.value)}
                placeholder="Enter shopId (e.g. shop_xyz12)"
                aria-label="Shop ID to blacklist"
                className="px-3 py-2 rounded-xl border border-red-200 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600 min-h-[40px]"
              />
              <input
                type="text"
                maxLength={300}
                value={blacklistReasonInput}
                onChange={(e) => setBlacklistReasonInput(e.target.value)}
                placeholder="Reason (optional, e.g. Policy violation)"
                aria-label="Blacklist reason"
                className="px-3 py-2 rounded-xl border border-red-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600 min-h-[40px]"
              />
              <button
                type="submit"
                disabled={busyBlacklistShopId !== null || !blacklistShopIdInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 transition-colors disabled:opacity-50 min-h-[40px]"
              >
                <Ban className="w-3.5 h-3.5" />
                {busyBlacklistShopId ? 'Applying...' : 'Blacklist Shop ID'}
              </button>
            </div>
          </form>

          {/* Registered Shops Directory */}
          {shops.length === 0 ? (
            <p className="text-xs text-slate-500">
              No partner shops registered yet. Shop Owners register their shops from Profile, or you can blacklist a future <code className="font-mono">shopId</code> above.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {shops.map((s) => {
                const busy = busyShopId === s.shopId || busyBlacklistShopId === s.shopId;
                const isBlacklisted = blacklistedShopIdSet.has(s.shopId);
                return (
                  <div
                    key={s.shopId}
                    className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isBlacklisted ? 'bg-red-50/40 px-3 rounded-xl' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{s.storeName}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-mono text-xs text-slate-600">{s.shopId}</span>
                        {isBlacklisted && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold uppercase tracking-wide">
                            <Ban className="w-3 h-3" />
                            BLACKLISTED
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        Delivery {formatRupees(s.deliveryFee)} · Min Order {formatRupees(s.minOrderAmount)} · Free above {formatRupees(s.freeDeliveryAbove)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          s.isOpen ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${s.isOpen ? 'bg-emerald-600' : 'bg-red-600'}`} aria-hidden="true" />
                        {s.isOpen ? 'Open' : 'Closed'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span
                        className={`text-xs font-semibold ${
                          s.acceptingOrders ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {s.acceptingOrders ? 'Accepting' : 'Paused'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span
                        className={`text-xs font-medium ${
                          s.isActive ? 'text-slate-700' : 'text-slate-500'
                        }`}
                      >
                        {s.isActive ? 'Listed' : 'Unlisted'}
                      </span>
                      {s.shopId !== 'main' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            applyBlacklistMutation(
                              s.shopId,
                              !isBlacklisted,
                              isBlacklisted ? 'Restored by Admin' : 'Blacklisted by Admin'
                            )
                          }
                          className={`ml-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                            isBlacklisted
                              ? 'bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                              : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          {isBlacklisted ? (
                            <>
                              <ShieldOff className="w-3.5 h-3.5" />
                              Unblacklist
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              Blacklist Shop
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Active Blacklisted Shop IDs Registry */}
          {activeBlacklistedShops.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Active Blacklisted Shop IDs ({activeBlacklistedShops.length})
              </h4>
              <div className="divide-y divide-red-100 rounded-xl border border-red-200 bg-red-50/30">
                {activeBlacklistedShops.map((entry) => (
                  <div
                    key={entry.shopId}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold font-mono text-red-900">{entry.shopId}</div>
                      <div className="text-[11px] text-red-700 truncate">
                        {entry.reason || 'Blocked by Admin'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyBlacklistShopId === entry.shopId}
                      onClick={() => applyBlacklistMutation(entry.shopId, false)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50 self-start sm:self-center"
                    >
                      <ShieldOff className="w-3.5 h-3.5" />
                      {busyBlacklistShopId === entry.shopId ? 'Updating...' : 'Unblacklist'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: Rate & Stock Control (Admin Exclusive; View-Only for Shop Owners) */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <IndianRupee className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 font-display">
                {isGlobalAdmin ? 'Quick Rate, Stock & Catalog Control (Admin)' : 'Catalog Rate & Stock (View Only)'}
              </h3>
              <p className="text-xs text-slate-500">
                {isGlobalAdmin
                  ? 'Change rates (₹ / %), add or remove stock, add new items, or delete products across all shops. Customer App updates live on save.'
                  : 'View live rates and stock counts. Only Admin can change rates or add/remove stock.'}
              </p>
            </div>
          </div>

          {isGlobalAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenAddProductModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors min-h-[40px] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Product
              </button>
              {modifiedProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDrafts({})}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Discard ({modifiedProducts.length})
                </button>
              )}
              <button
                type="button"
                disabled={savingBatch || modifiedProducts.length === 0}
                onClick={handleSaveAllModified}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 min-h-[40px] whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {savingBatch
                  ? 'Syncing...'
                  : `Save All Changes (${modifiedProducts.length})`}
              </button>
            </div>
          )}
        </div>

        {/* Filters + Bulk Adjustment Controls */}
        <div className="flex flex-col xl:flex-row gap-3 justify-between">
          <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search item rate or stock..."
                className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>

            {isGlobalAdmin && shops.length > 0 && (
              <select
                value={shopFilter}
                onChange={(e) => setShopFilter(e.target.value)}
                aria-label="Filter rate & stock by shop"
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              >
                <option value="all">All Shops</option>
                {shops.map((s) => (
                  <option key={s.shopId} value={s.shopId}>
                    {s.storeName} ({s.shopId})
                  </option>
                ))}
              </select>
            )}

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter rate & stock by category"
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <div className="inline-flex p-1 bg-slate-100 rounded-xl self-start">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'in_stock', label: 'In Stock' },
                  { id: 'low_stock', label: 'Low' },
                  { id: 'out_of_stock', label: 'Out (0)' },
                ] as { id: StockFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap min-h-[34px] transition-colors ${
                    stockFilter === tab.id ? 'bg-[#0D241C] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Bulk Rate & Restock Toolbar (Admin Only) */}
          {isGlobalAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2 py-1 bg-slate-50/80">
              <span className="text-[11px] font-semibold text-slate-600 px-1">Rate %:</span>
              <input
                type="number"
                min="1"
                max="100"
                value={bulkPercent}
                onChange={(e) => setBulkPercent(e.target.value)}
                aria-label="Bulk rate adjustment percentage"
                className="w-12 px-1.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono text-center focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
              <button
                type="button"
                disabled={filteredProducts.length === 0}
                onClick={() => applyBulkPricePercent(1)}
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
              >
                +{bulkPercent || 0}%
              </button>
              <button
                type="button"
                disabled={filteredProducts.length === 0}
                onClick={() => applyBulkPricePercent(-1)}
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
              >
                -{bulkPercent || 0}%
              </button>
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2 py-1 bg-slate-50/80">
              <span className="text-[11px] font-semibold text-slate-600 px-1">Rate ₹:</span>
              <input
                type="number"
                min="1"
                max="50000"
                value={bulkFixedAmount}
                onChange={(e) => setBulkFixedAmount(e.target.value)}
                aria-label="Bulk rate adjustment rupees"
                className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono text-center focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
              <button
                type="button"
                disabled={filteredProducts.length === 0}
                onClick={() => applyBulkPriceFixed(1)}
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
              >
                +₹{bulkFixedAmount || 0}
              </button>
              <button
                type="button"
                disabled={filteredProducts.length === 0}
                onClick={() => applyBulkPriceFixed(-1)}
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
              >
                -₹{bulkFixedAmount || 0}
              </button>
            </div>

            <button
              type="button"
              disabled={filteredProducts.length === 0}
              onClick={() => applyBulkRestock('add10')}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              +10 Stock
            </button>
            <button
              type="button"
              disabled={filteredProducts.length === 0}
              onClick={() => applyBulkRestock('sub10')}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              -10 Stock
            </button>
            <button
              type="button"
              disabled={filteredProducts.length === 0}
              onClick={() => applyBulkRestock('zero')}
              className="px-3 py-2 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              Set 0 Stock
            </button>
            <button
              type="button"
              disabled={filteredProducts.length === 0}
              onClick={() => applyBulkRestock('restock25')}
              className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              Refill 0-Stock (25)
            </button>
          </div>
          )}
        </div>

        {/* Editable Rate & Stock Table */}
        {loading ? (
          <div className="space-y-2.5 py-2">
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-900">
              {products.length === 0 ? 'No Kirana products in Firestore yet' : 'No products match your filter'}
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab('products')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors min-h-[40px]"
            >
              Open Products & Load Kirana Catalog
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200/90 rounded-xl">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-3.5">Product</th>
                  <th className="py-3 px-3.5">Rate (₹)</th>
                  <th className="py-3 px-3.5">Stock Qty</th>
                  <th className="py-3 px-3.5">Customer Visibility</th>
                  <th className="py-3 px-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredProducts.map((product) => {
                  const d = getDraft(product);
                  const modified = isProductModified(product);
                  const draftStockNum = Math.max(0, Math.floor(Number(d.stock) || 0));
                  const isBusy = busyProductId === product.id;

                  return (
                    <tr
                      key={product.id}
                      className={modified ? 'bg-emerald-50/50' : 'hover:bg-slate-50/70 transition-colors'}
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {product.imageUrl ? (
                            <img
                              src={product.imageUrl}
                              alt={product.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                              <Package className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                              {product.name}
                            </div>
                            <div className="flex items-center flex-wrap gap-2 text-[11px] text-slate-500">
                              <span>{product.categoryName} · {product.unit}</span>
                              {isGlobalAdmin && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                  shop:{product.shopId || 'main'}
                                </span>
                              )}
                              {(!product.categoryId || !categoryIdSet.has(product.categoryId)) && (
                                <span className="text-red-600 font-semibold">
                                  Missing category
                                </span>
                              )}
                              {isGlobalAdmin && (
                                <label className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline cursor-pointer">
                                  <Upload className="w-3 h-3" />
                                  {uploadingPhotoId === product.id ? 'Uploading...' : 'Photo (5 MB)'}
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={uploadingPhotoId === product.id}
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) handleQuickProductPhotoUpload(product, file);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5">
                        {!isGlobalAdmin ? (
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {formatRupees(product.price)}
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <span className="text-slate-400 font-mono">₹</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={d.price}
                              onChange={(e) => updateProductDraft(product, { price: e.target.value })}
                              aria-label={`Rate for ${product.name}`}
                              className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono tabular-nums text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                            />
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3.5">
                        {!isGlobalAdmin ? (
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              product.stock === 0
                                ? 'text-red-600'
                                : product.stock <= 5
                                  ? 'text-amber-700'
                                  : 'text-slate-900'
                            }`}
                          >
                            {product.stock === 0
                              ? '0 (Out)'
                              : product.stock <= 5
                                ? `${product.stock} Low`
                                : `${product.stock} qty`}
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={draftStockNum === 0}
                                onClick={() =>
                                  updateProductDraft(product, {
                                    stock: String(Math.max(0, draftStockNum - 1)),
                                  })
                                }
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                                aria-label={`Decrease stock for ${product.name}`}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                min="0"
                                value={d.stock}
                                onChange={(e) => updateProductDraft(product, { stock: e.target.value })}
                                aria-label={`Stock for ${product.name}`}
                                className={`w-16 px-2 py-1.5 rounded-lg border bg-white font-mono tabular-nums text-xs font-semibold text-center focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 ${
                                  draftStockNum === 0
                                    ? 'border-red-300 text-red-600'
                                    : draftStockNum <= 5
                                      ? 'border-amber-300 text-amber-700'
                                      : 'border-slate-300 text-slate-900'
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateProductDraft(product, {
                                    stock: String(draftStockNum + 1),
                                  })
                                }
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-100"
                                aria-label={`Increase stock for ${product.name}`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                            {draftStockNum > 0 && draftStockNum <= 5 && (
                              <span className="text-[10px] font-semibold text-amber-700">Low</span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3.5">
                        {!isGlobalAdmin ? (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                              product.stock === 0
                                ? 'bg-red-50 text-red-700'
                                : product.isAvailable
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {product.stock === 0 ? 'Out of Stock' : product.isAvailable ? 'Visible' : 'Hidden'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={draftStockNum === 0}
                            onClick={() =>
                              updateProductDraft(product, { isAvailable: !d.isAvailable })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                              draftStockNum === 0
                                ? 'bg-red-50 text-red-700 cursor-not-allowed'
                                : d.isAvailable
                                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {draftStockNum === 0 ? (
                              <>
                                <EyeOff className="w-3 h-3" />
                                Out of Stock
                              </>
                            ) : d.isAvailable ? (
                              <>
                                <Eye className="w-3 h-3" />
                                Visible
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3 h-3" />
                                Hidden
                              </>
                            )}
                          </button>
                        )}
                      </td>

                      <td className="py-2.5 px-3.5 text-right">
                        {!isGlobalAdmin ? (
                          <span className="text-[11px] font-semibold text-slate-500">
                            Admin Only
                          </span>
                        ) : (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy || !modified}
                            onClick={() => handleSaveSingleProduct(product)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                              modified
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-slate-100 text-slate-400 cursor-default'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            {isBusy ? 'Saving...' : modified ? 'Update' : 'Synced'}
                          </button>

                          {confirmDeleteId === product.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingProductId === product.id}
                                onClick={() => handleDeleteQuickProduct(product)}
                                className="px-2 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 disabled:opacity-50"
                              >
                                {deletingProductId === product.id ? '...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(product.id)}
                              aria-label={`Delete ${product.name}`}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* SECTION 3: Category Visibility + Live Orders Monitor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Category Visibility Control (Admin Exclusive; View Only for Shop Owners) */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
                <Package className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  {isGlobalAdmin ? 'Category Visibility Control (Admin)' : 'Categories (View Only)'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isGlobalAdmin
                    ? 'Show or hide entire Kirana categories in the Customer App.'
                    : 'Category visibility is managed by Admin.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('products')}
              className="text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
            >
              {isGlobalAdmin ? 'Manage All' : 'View All'}
            </button>
          </div>

          {categories.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No categories added yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {categories.map((cat) => (
                <div key={cat.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{cat.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      /{cat.slug} · Order {cat.sortOrder}
                      {isGlobalAdmin && cat.shopId ? ` · ${cat.shopId}` : ''}
                    </div>
                  </div>
                  {!isGlobalAdmin ? (
                    <span
                      className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap ${
                        cat.isActive
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {cat.isActive ? 'Active' : 'Hidden'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyCategoryId === cat.id}
                      onClick={() => handleToggleCategoryActive(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] whitespace-nowrap transition-colors ${
                        cat.isActive
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat.isActive ? 'Active' : 'Hidden'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Live Orders Queue Monitor */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  {isGlobalAdmin ? 'Live Order Queue Monitor (View Only)' : 'Live Order Queue Control'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isGlobalAdmin
                    ? 'Observe incoming order requests across all shops. Acceptance & dispatch belong to each Shop Owner.'
                    : 'Accept, dispatch, or mark incoming orders delivered.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('orders')}
              className="text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
            >
              All Orders
            </button>
          </div>

          {pendingOrders.length === 0 && activeFulfillmentOrders.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No pending or active orders right now. Incoming Customer App orders will appear here in real time.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {[...pendingOrders, ...activeFulfillmentOrders].slice(0, 6).map((order) => (
                <div key={order.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono">{order.orderNumber}</span>
                      <span className="text-slate-300">·</span>
                      <span>{order.customerName}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums text-emerald-700">
                        {formatRupees(order.totalAmount)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 capitalize flex flex-wrap items-center gap-1.5">
                      <span>Status: {order.status.replace(/_/g, ' ')} · {order.itemCount} item{order.itemCount === 1 ? '' : 's'}</span>
                      {isGlobalAdmin && (
                        <span className="font-mono normal-case text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {order.shopName || order.shopId || 'main'}
                        </span>
                      )}
                    </div>
                  </div>

                  {isGlobalAdmin ? (
                    <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                      Shop Owner Action Only
                    </span>
                  ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(order.status === 'new' || order.status === 'pending') && (
                      <>
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => handleQuickOrderAction(order.id, 'accepted')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => handleQuickOrderAction(order.id, 'rejected')}
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 transition-colors disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {(order.status === 'accepted' || order.status === 'preparing' || order.status === 'ready_for_delivery') && (
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleQuickOrderAction(order.id, 'out_for_delivery')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                      >
                        <Truck className="w-3 h-3" />
                        Out for Delivery
                      </button>
                    )}
                    {order.status === 'out_for_delivery' && (
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleQuickOrderAction(order.id, 'delivered')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        Mark Delivered
                      </button>
                    )}
                  </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Inline Add Product Modal (Admin Only) */}
      {showAddModal && isGlobalAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-4 animate-subtle-enter">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 font-display">Add Product (Admin Control)</h3>
                <p className="text-xs text-slate-500">Creates live SKU in products &amp; market_prices.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add Product modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuickProduct} className="space-y-3">
              {isGlobalAdmin && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Target Shop ID
                  </label>
                  <select
                    value={newProdShopId}
                    onChange={(e) => setNewProdShopId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                  >
                    <option value="main">main (Primary Storefront)</option>
                    {shops
                      .filter((s) => s.shopId !== 'main')
                      .map((s) => (
                        <option key={s.shopId} value={s.shopId}>
                          {s.storeName} ({s.shopId})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Category
                </label>
                <select
                  required
                  value={newProdCatId}
                  onChange={(e) => setNewProdCatId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                >
                  {categories.length === 0 ? (
                    <option value="">No categories available — create one in Products</option>
                  ) : (
                    categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="e.g., Fortune Mustard Oil"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rate (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newProdPrice}
                    onChange={(e) => setNewProdPrice(e.target.value)}
                    placeholder="145"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Stock</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={newProdStock}
                    onChange={(e) => setNewProdStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={newProdUnit}
                    onChange={(e) => setNewProdUnit(e.target.value)}
                    placeholder="1 L"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">SKU (optional)</label>
                <input
                  type="text"
                  maxLength={64}
                  value={newProdSku}
                  onChange={(e) => setNewProdSku(e.target.value)}
                  placeholder="e.g., OIL-FM-1L"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[38px]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingProduct || categories.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 min-h-[40px]"
                >
                  {creatingProduct ? 'Saving...' : 'Create & Sync Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
