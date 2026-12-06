import React, { useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  FolderPlus,
  ImagePlus,
  Minus,
  Package,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatRupees } from '../lib/currency';
import {
  db,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { uploadProductPhoto } from '../lib/imageUpload';
import type { Category, MarketPrice, Product, Shop } from '../types';

interface ProductsViewProps {
  products: Product[];
  marketPrices: Record<string, MarketPrice>;
  categories: Category[];
  loading: boolean;
  sessionToken: string | null;
  firebaseReady: boolean;
  firebaseUserUid: string | null;
  activeShopId: string;
  shopOwnerUid: string | null;
  isGlobalAdmin: boolean;
  shops: Shop[];
  onRequireFirebaseAuth: () => void;
}

const CURATED_CATEGORY_IMAGES = [
  { label: 'Atta, Rice & Dal', url: '/src/assets/images/category_pantry_staples_1795618351587.jpg' },
  { label: 'Spices & Cooking Oil', url: '/src/assets/images/category_spices_masala_1795843863345.jpg' },
  { label: 'Tea, Sugar & Snacks', url: '/src/assets/images/category_tea_snacks_1795843863252.jpg' },
  { label: 'Dairy & Everyday Needs', url: '/src/assets/images/category_dairy_bakery_1795618351820.jpg' },
];

interface KiranaCategoryTemplate {
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  sortOrder: number;
}

interface KiranaProductTemplate {
  name: string;
  categorySlug: string;
  description: string;
  price: number;
  unit: string;
  stock: number;
  sku: string;
  imageUrl: string;
}

const KIRANA_STARTER_CATEGORIES: KiranaCategoryTemplate[] = [
  {
    name: 'Atta, Rice & Dal',
    slug: 'atta-rice-dal',
    description: 'Wheat flour, basmati rice, pulses, and daily pantry staples',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
    sortOrder: 1,
  },
  {
    name: 'Cooking Oil & Ghee',
    slug: 'cooking-oil-ghee',
    description: 'Mustard oil, refined cooking oil, and pure desi ghee',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
    sortOrder: 2,
  },
  {
    name: 'Spices, Salt & Masala',
    slug: 'spices-masala',
    description: 'Haldi, mirch, jeera, iodized salt, and whole kirana spices',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
    sortOrder: 3,
  },
  {
    name: 'Tea, Sugar & Snacks',
    slug: 'tea-sugar-snacks',
    description: 'Assam tea leaves, sugar, biscuits, and packaged snacks',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
    sortOrder: 4,
  },
  {
    name: 'Home & Personal Care',
    slug: 'home-personal-care',
    description: 'Detergent powder, bathing soaps, and daily household essentials',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
    sortOrder: 5,
  },
  {
    name: 'Dairy, Bread & Eggs',
    slug: 'dairy-bread-eggs',
    description: 'Fresh milk, curd, paneer, bakery bread, butter, and farm eggs',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
    sortOrder: 6,
  },
  {
    name: 'Fruits & Vegetables',
    slug: 'fruits-vegetables',
    description: 'Daily fresh potatoes, onions, tomatoes, leafy greens, and seasonal fruits',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
    sortOrder: 7,
  },
  {
    name: 'Cold Drinks & Juices',
    slug: 'cold-drinks-juices',
    description: 'Soft drinks, fruit juices, lassi, buttermilk, and packaged water',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
    sortOrder: 8,
  },
  {
    name: 'Noodles, Pasta & Sauces',
    slug: 'noodles-pasta-sauces',
    description: 'Instant noodles, vermicelli, pasta, tomato ketchup, and jams',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
    sortOrder: 9,
  },
  {
    name: 'Dry Fruits & Pooja Items',
    slug: 'dry-fruits-pooja',
    description: 'Almonds, cashews, raisins, agarbatti, camphor, and pooja essentials',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
    sortOrder: 10,
  },
];

const KIRANA_STARTER_PRODUCTS: KiranaProductTemplate[] = [
  {
    name: 'Chakki Fresh Wheat Atta',
    categorySlug: 'atta-rice-dal',
    description: 'Stone-ground whole wheat flour for soft rotis',
    price: 220,
    unit: '5 kg',
    stock: 40,
    sku: 'KIR-101',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
  },
  {
    name: 'Basmati Rice Premium',
    categorySlug: 'atta-rice-dal',
    description: 'Long-grain aged aromatic basmati rice',
    price: 540,
    unit: '5 kg',
    stock: 30,
    sku: 'KIR-102',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
  },
  {
    name: 'Toor Dal (Arhar)',
    categorySlug: 'atta-rice-dal',
    description: 'Unpolished yellow pigeon pea lentils',
    price: 165,
    unit: '1 kg',
    stock: 45,
    sku: 'KIR-103',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
  },
  {
    name: 'Moong Dal Yellow',
    categorySlug: 'atta-rice-dal',
    description: 'Split yellow moong lentils for everyday cooking',
    price: 145,
    unit: '1 kg',
    stock: 35,
    sku: 'KIR-104',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
  },
  {
    name: 'Kachi Ghani Mustard Oil',
    categorySlug: 'cooking-oil-ghee',
    description: 'Cold-pressed pure sarson cooking oil',
    price: 160,
    unit: '1 L',
    stock: 32,
    sku: 'KIR-201',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
  {
    name: 'Pure Desi Cow Ghee',
    categorySlug: 'cooking-oil-ghee',
    description: 'Rich granular clarified cow butter for cooking and tadka',
    price: 340,
    unit: '500 ml',
    stock: 20,
    sku: 'KIR-202',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
  },
  {
    name: 'Iodized Tata Salt',
    categorySlug: 'spices-masala',
    description: 'Vacuum evaporated iodized everyday table salt',
    price: 28,
    unit: '1 kg',
    stock: 80,
    sku: 'KIR-301',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
  {
    name: 'Haldi (Turmeric) Powder',
    categorySlug: 'spices-masala',
    description: 'Pure aromatic ground turmeric spice powder',
    price: 65,
    unit: '200 g',
    stock: 50,
    sku: 'KIR-302',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
  {
    name: 'Lal Mirch (Red Chili) Powder',
    categorySlug: 'spices-masala',
    description: 'Fine vibrant red chili powder for curries and tadka',
    price: 75,
    unit: '200 g',
    stock: 45,
    sku: 'KIR-303',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
  {
    name: 'Whole Jeera (Cumin Seeds)',
    categorySlug: 'spices-masala',
    description: 'Cleaned whole cumin seeds for daily tempering',
    price: 110,
    unit: '200 g',
    stock: 40,
    sku: 'KIR-304',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
  {
    name: 'Assam Leaf Tea',
    categorySlug: 'tea-sugar-snacks',
    description: 'Strong CTC Assam tea leaves for daily chai',
    price: 210,
    unit: '500 g',
    stock: 38,
    sku: 'KIR-401',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
  },
  {
    name: 'Refined White Sugar',
    categorySlug: 'tea-sugar-snacks',
    description: 'Clean crystal granulated cane sugar',
    price: 48,
    unit: '1 kg',
    stock: 60,
    sku: 'KIR-402',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
  },
  {
    name: 'Glucose Tea Biscuits',
    categorySlug: 'tea-sugar-snacks',
    description: 'Crispy family-pack tea-time glucose biscuits',
    price: 30,
    unit: '250 g',
    stock: 65,
    sku: 'KIR-403',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
  },
  {
    name: 'Detergent Washing Powder',
    categorySlug: 'home-personal-care',
    description: 'Everyday stain-removal laundry washing powder',
    price: 115,
    unit: '1 kg',
    stock: 40,
    sku: 'KIR-501',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
  },
  {
    name: 'Herbal Bathing Soap (Pack of 4)',
    categorySlug: 'home-personal-care',
    description: 'Moisturizing daily care bathing soap value pack',
    price: 140,
    unit: '400 g',
    stock: 36,
    sku: 'KIR-502',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
  },
  {
    name: 'Full Cream Fresh Milk',
    categorySlug: 'dairy-bread-eggs',
    description: 'Pasteurized daily fresh full cream milk pouch',
    price: 34,
    unit: '500 ml',
    stock: 40,
    sku: 'KIR-601',
    imageUrl: '/src/assets/images/category_dairy_bakery_1795618351820.jpg',
  },
  {
    name: 'Fresh Red Onions & Potatoes Combo',
    categorySlug: 'fruits-vegetables',
    description: 'Farm-fresh kitchen staple onions and potatoes',
    price: 75,
    unit: '2 kg',
    stock: 50,
    sku: 'KIR-701',
    imageUrl: '/src/assets/images/category_pantry_staples_1795618351587.jpg',
  },
  {
    name: 'Mixed Fruit Juice Tetra Pack',
    categorySlug: 'cold-drinks-juices',
    description: 'Refreshing chilled mixed fruit beverage pack',
    price: 110,
    unit: '1 L',
    stock: 30,
    sku: 'KIR-801',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
  },
  {
    name: 'Masala Instant Noodles (4-Pack)',
    categorySlug: 'noodles-pasta-sauces',
    description: 'Quick 2-minute family pack masala noodles',
    price: 56,
    unit: '280 g',
    stock: 55,
    sku: 'KIR-901',
    imageUrl: '/src/assets/images/category_tea_snacks_1795843863252.jpg',
  },
  {
    name: 'California Almonds (Badam)',
    categorySlug: 'dry-fruits-pooja',
    description: 'Crunchy whole roasted-ready almonds',
    price: 225,
    unit: '250 g',
    stock: 25,
    sku: 'KIR-1001',
    imageUrl: '/src/assets/images/category_spices_masala_1795843863345.jpg',
  },
];

export const ProductsView: React.FC<ProductsViewProps> = ({
  products,
  marketPrices,
  categories,
  loading,
  sessionToken,
  firebaseReady,
  firebaseUserUid,
  activeShopId,
  shopOwnerUid,
  isGlobalAdmin,
  shops,
  onRequireFirebaseAuth,
}) => {
  const [subTab, setSubTab] = useState<'products' | 'categories'>('products');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [adminShopFilter, setAdminShopFilter] = useState<string>('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [seedingKirana, setSeedingKirana] = useState(false);

  const effectiveShopId = isGlobalAdmin
    ? adminShopFilter !== 'all'
      ? adminShopFilter
      : activeShopId || 'main'
    : activeShopId;

  // Product modal state
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pCategoryId, setPCategoryId] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pUnit, setPUnit] = useState('1 kg');
  const [pStock, setPStock] = useState('25');
  const [pSku, setPSku] = useState('');
  const [pDescription, setPDescription] = useState('');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pAvailable, setPAvailable] = useState(true);
  const [pTargetShopId, setPTargetShopId] = useState('main');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);

  // Category modal state
  const [showCatModal, setShowCatModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [cName, setCName] = useState('');
  const [cSlug, setCSlug] = useState('');
  const [cDescription, setCDescription] = useState('');
  const [cImageUrl, setCImageUrl] = useState('');
  const [cSortOrder, setCSortOrder] = useState('1');
  const [cActive, setCActive] = useState(true);
  const [cTargetShopId, setCTargetShopId] = useState('main');
  const [savingCat, setSavingCat] = useState(false);

  // Delete confirmation state (no window.confirm)
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [confirmDeleteCategoryId, setConfirmDeleteCategoryId] = useState<string | null>(null);

  // Inline quick price & stock edit state
  const [inlinePriceId, setInlinePriceId] = useState<string | null>(null);
  const [inlinePriceVal, setInlinePriceVal] = useState('');
  const [inlineStockId, setInlineStockId] = useState<string | null>(null);
  const [inlineStockVal, setInlineStockVal] = useState('');
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  const filteredCategories = useMemo(() => {
    if (!isGlobalAdmin || adminShopFilter === 'all') return categories;
    return categories.filter((c) => (c.shopId || 'main') === adminShopFilter);
  }, [categories, isGlobalAdmin, adminShopFilter]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (isGlobalAdmin && adminShopFilter !== 'all' && (p.shopId || 'main') !== adminShopFilter) {
        return false;
      }
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategory, search, isGlobalAdmin, adminShopFilter]);

  const handleLoadKiranaCatalog = async () => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    setSeedingKirana(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const targetShopId = effectiveShopId || 'main';
    const targetShop = shops.find((s) => s.shopId === targetShopId);
    const resolvedOwnerUid = targetShop?.ownerUid || shopOwnerUid;

    try {
      const scopedCategories = categories.filter((c) => (c.shopId || 'main') === targetShopId);
      const scopedProducts = products.filter((p) => (p.shopId || 'main') === targetShopId);

      const categoryBySlug = new Map<string, { id: string; name: string }>();
      for (const existingCat of scopedCategories) {
        categoryBySlug.set(existingCat.slug.toLowerCase(), {
          id: existingCat.id,
          name: existingCat.name,
        });
      }

      let addedCategories = 0;
      for (const tpl of KIRANA_STARTER_CATEGORIES) {
        const existing = categoryBySlug.get(tpl.slug);
        if (existing) continue;

        const catPayload: Record<string, unknown> = {
          shopId: targetShopId,
          name: tpl.name.slice(0, 80),
          slug: tpl.slug.slice(0, 80),
          description: tpl.description.slice(0, 300),
          imageUrl: tpl.imageUrl.slice(0, 1500),
          sortOrder: tpl.sortOrder,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (resolvedOwnerUid) catPayload.shopOwnerUid = resolvedOwnerUid;

        const docRef = await addDoc(collection(db, 'categories'), catPayload).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, 'categories')
        );

        if (docRef) {
          categoryBySlug.set(tpl.slug, { id: docRef.id, name: tpl.name });
          addedCategories++;
        }
      }

      const existingNames = new Set(scopedProducts.map((p) => p.name.trim().toLowerCase()));
      const existingSkus = new Set(
        scopedProducts.map((p) => (p.sku || '').trim().toUpperCase()).filter(Boolean)
      );

      let addedProducts = 0;
      const actorUid = firebaseUserUid || resolvedOwnerUid || '';
      for (const item of KIRANA_STARTER_PRODUCTS) {
        if (existingNames.has(item.name.toLowerCase()) || existingSkus.has(item.sku.toUpperCase())) {
          continue;
        }
        const catInfo = categoryBySlug.get(item.categorySlug);
        if (!catInfo) continue;

        const cleanPrice = Number(item.price.toFixed(2));
        const prodRef = doc(collection(db, 'products'));
        const prodPayload: Record<string, unknown> = {
          shopId: targetShopId,
          name: item.name.slice(0, 120),
          categoryId: catInfo.id,
          categoryName: catInfo.name.slice(0, 80),
          description: item.description.slice(0, 600),
          price: cleanPrice,
          unit: item.unit.slice(0, 40),
          stock: item.stock,
          isAvailable: true,
          imageUrl: item.imageUrl.slice(0, 1500),
          sku: item.sku.slice(0, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (resolvedOwnerUid) prodPayload.shopOwnerUid = resolvedOwnerUid;

        const batch = writeBatch(db);
        batch.set(prodRef, prodPayload);
        if (actorUid) {
          const mpPayload: Record<string, unknown> = {
            productId: prodRef.id,
            shopId: targetShopId,
            productName: item.name.slice(0, 120),
            unit: item.unit.slice(0, 40),
            price: cleanPrice,
            currency: 'INR',
            isActive: true,
            updatedBy: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (resolvedOwnerUid) mpPayload.shopOwnerUid = resolvedOwnerUid;
          batch.set(doc(db, 'market_prices', prodRef.id), mpPayload);
        }

        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `products/${prodRef.id}`)
        );

        addedProducts++;
      }

      if (addedCategories === 0 && addedProducts === 0) {
        setStatusMsg(`All Kirana Store starter categories and items are already in shop "${targetShopId}".`);
      } else {
        setStatusMsg(
          `Added ${addedCategories} Kirana categor${addedCategories === 1 ? 'y' : 'ies'} and ${addedProducts} Kirana store item${addedProducts === 1 ? '' : 's'} to shop "${targetShopId}".`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Kirana starter catalog.');
    } finally {
      setSeedingKirana(false);
    }
  };

  const applyKiranaPresetToForm = (preset: KiranaProductTemplate) => {
    setPName(preset.name);
    setPUnit(preset.unit);
    setPPrice(preset.price.toFixed(2));
    setPStock(String(preset.stock));
    setPSku(preset.sku);
    setPDescription(preset.description);
    setPImageUrl(preset.imageUrl);
    const matchedCat = categories.find((c) => c.slug.toLowerCase() === preset.categorySlug);
    if (matchedCat) {
      setPCategoryId(matchedCat.id);
    }
  };

  const applyCategoryPresetToForm = (preset: KiranaCategoryTemplate) => {
    setCName(preset.name);
    setCSlug(preset.slug);
    setCDescription(preset.description);
    setCImageUrl(preset.imageUrl);
    setCSortOrder(String(preset.sortOrder));
  };

  const openNewProductModal = () => {
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    const defaultShop = effectiveShopId || shops[0]?.shopId || 'main';
    setEditingProduct(null);
    setPName('');
    setPTargetShopId(defaultShop);
    const scopedCat = categories.find((c) => (c.shopId || 'main') === defaultShop) || categories[0];
    setPCategoryId(scopedCat?.id || '');
    setPPrice('');
    setPUnit('1 kg');
    setPStock('25');
    setPSku('');
    setPDescription('');
    setPImageUrl(CURATED_CATEGORY_IMAGES[0].url);
    setPAvailable(true);
    setErrorMsg(null);
    setShowProductModal(true);
  };

  const openEditProductModal = (product: Product) => {
    setEditingProduct(product);
    setPName(product.name);
    setPTargetShopId(product.shopId || 'main');
    setPCategoryId(product.categoryId);
    setPPrice(String(product.price));
    setPUnit(product.unit);
    setPStock(String(product.stock));
    setPSku(product.sku || '');
    setPDescription(product.description || '');
    setPImageUrl(product.imageUrl || '');
    setPAvailable(product.isAvailable);
    setErrorMsg(null);
    setShowProductModal(true);
  };

  const openNewCategoryModal = () => {
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    setEditingCategory(null);
    setCTargetShopId(effectiveShopId || shops[0]?.shopId || 'main');
    setCName('');
    setCSlug('');
    setCDescription('');
    setCImageUrl(CURATED_CATEGORY_IMAGES[0].url);
    setCSortOrder(String(categories.length + 1));
    setCActive(true);
    setErrorMsg(null);
    setShowCatModal(true);
  };

  const openEditCategoryModal = (cat: Category) => {
    setEditingCategory(cat);
    setCName(cat.name);
    setCSlug(cat.slug);
    setCDescription(cat.description || '');
    setCImageUrl(cat.imageUrl || '');
    setCSortOrder(String(cat.sortOrder));
    setCActive(cat.isActive);
    setErrorMsg(null);
    setShowCatModal(true);
  };

  const handleStorageUpload = async (
    file: File,
    folder: 'products' | 'categories',
    onComplete: (url: string) => void
  ) => {
    setErrorMsg(null);
    setUploadProgress(5);
    try {
      const result = await uploadProductPhoto(file, folder, sessionToken, (pct) => {
        setUploadProgress(pct);
      });
      setUploadProgress(null);
      onComplete(result.url);
    } catch (err) {
      setUploadProgress(null);
      setErrorMsg(err instanceof Error ? `Photo upload failed: ${err.message}` : 'Photo upload failed.');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGlobalAdmin) return;
    setErrorMsg(null);
    if (!firebaseReady) {
      setErrorMsg('Connect your verified Google Firebase account before saving products.');
      onRequireFirebaseAuth();
      return;
    }
    const cat = categories.find((c) => c.id === pCategoryId);
    if (!cat) {
      setErrorMsg('Selected category is missing in Firestore. Please create or select an active Kirana category first.');
      return;
    }
    const priceNum = Number(pPrice);
    const stockNum = Number(pStock);
    if (Number.isNaN(priceNum) || priceNum < 0 || priceNum > 1000000) {
      setErrorMsg('Price must be between 0 and 1,000,000.');
      return;
    }
    if (Number.isNaN(stockNum) || stockNum < 0 || stockNum > 1000000) {
      setErrorMsg('Stock must be between 0 and 1,000,000.');
      return;
    }

    const flooredStock = Math.floor(stockNum);
    const cleanPrice = Number(priceNum.toFixed(2));
    const cleanName = pName.trim().slice(0, 120);
    const cleanUnit = (pUnit.trim() || '1 unit').slice(0, 40);
    setSavingProduct(true);
    const payload: Record<string, unknown> = {
      name: cleanName,
      categoryId: cat.id,
      categoryName: cat.name.slice(0, 80),
      price: cleanPrice,
      unit: cleanUnit,
      isAvailable: pAvailable && flooredStock > 0,
      updatedAt: serverTimestamp(),
    };
    if (!editingProduct || flooredStock !== editingProduct.stock) {
      payload.stock = flooredStock;
    }
    if (pDescription.trim()) payload.description = pDescription.trim().slice(0, 600);
    if (pImageUrl.trim()) payload.imageUrl = pImageUrl.trim().slice(0, 1500);
    if (pSku.trim()) payload.sku = pSku.trim().slice(0, 64);

    try {
      const batch = writeBatch(db);
      if (editingProduct) {
        const path = `products/${editingProduct.id}`;
        batch.update(doc(db, 'products', editingProduct.id), payload);

        if (firebaseUserUid) {
          const existingMp = marketPrices[editingProduct.id];
          const mpRef = doc(db, 'market_prices', editingProduct.id);
          const prevPrice = Number(editingProduct.price.toFixed(2));
          if (existingMp) {
            const mpUpdate: Record<string, unknown> = {
              productName: cleanName,
              unit: cleanUnit,
              price: cleanPrice,
              currency: 'INR',
              isActive: true,
              updatedBy: firebaseUserUid,
              updatedAt: serverTimestamp(),
            };
            if (cleanPrice !== prevPrice) {
              mpUpdate.previousPrice = prevPrice;
            }
            batch.update(mpRef, mpUpdate);
          } else {
            const mpCreate: Record<string, unknown> = {
              productId: editingProduct.id,
              productName: cleanName,
              unit: cleanUnit,
              price: cleanPrice,
              currency: 'INR',
              isActive: true,
              updatedBy: firebaseUserUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (editingProduct.shopId || cat.shopId) {
              mpCreate.shopId = editingProduct.shopId || cat.shopId;
            }
            if (editingProduct.shopOwnerUid || shopOwnerUid) {
              mpCreate.shopOwnerUid = editingProduct.shopOwnerUid || shopOwnerUid;
            }
            if (cleanPrice !== prevPrice) {
              mpCreate.previousPrice = prevPrice;
            }
            batch.set(mpRef, mpCreate);
          }
        }

        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        const targetShopId = isGlobalAdmin
          ? pTargetShopId || cat.shopId || effectiveShopId || 'main'
          : cat.shopId || effectiveShopId || 'main';
        const targetShop = shops.find((s) => s.shopId === targetShopId);
        const resolvedOwnerUid = targetShop?.ownerUid || shopOwnerUid;
        payload.shopId = targetShopId;
        if (resolvedOwnerUid) payload.shopOwnerUid = resolvedOwnerUid;
        payload.createdAt = serverTimestamp();

        const prodRef = doc(collection(db, 'products'));
        batch.set(prodRef, payload);

        const actorUid = firebaseUserUid || resolvedOwnerUid;
        if (actorUid) {
          const mpCreate: Record<string, unknown> = {
            productId: prodRef.id,
            shopId: targetShopId,
            productName: cleanName,
            unit: cleanUnit,
            price: cleanPrice,
            currency: 'INR',
            isActive: true,
            updatedBy: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (resolvedOwnerUid) mpCreate.shopOwnerUid = resolvedOwnerUid;
          batch.set(doc(db, 'market_prices', prodRef.id), mpCreate);
        }

        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `products/${prodRef.id}`)
        );
      }
      setShowProductModal(false);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessage(err, 'Unable to save product.'));
    } finally {
      setSavingProduct(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGlobalAdmin) return;
    setErrorMsg(null);
    if (!firebaseReady) {
      setErrorMsg('Connect your verified Google Firebase account before saving categories.');
      onRequireFirebaseAuth();
      return;
    }
    const cleanName = cName.trim().slice(0, 80);
    const derivedSlug = (cSlug.trim() || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

    if (cleanName.length < 2 || !/^[a-z0-9_-]{2,80}$/.test(derivedSlug)) {
      setErrorMsg('Category name must be at least 2 characters and slug must use lowercase letters/numbers.');
      return;
    }

    setSavingCat(true);
    const payload: Record<string, unknown> = {
      name: cleanName,
      slug: derivedSlug,
      sortOrder: Math.max(0, Math.floor(Number(cSortOrder) || 0)),
      isActive: cActive,
      updatedAt: serverTimestamp(),
    };
    if (cDescription.trim()) payload.description = cDescription.trim().slice(0, 300);
    if (cImageUrl.trim()) payload.imageUrl = cImageUrl.trim().slice(0, 1500);

    try {
      if (editingCategory) {
        const path = `categories/${editingCategory.id}`;
        await updateDoc(doc(db, 'categories', editingCategory.id), payload).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        const targetShopId = isGlobalAdmin ? cTargetShopId || effectiveShopId || 'main' : effectiveShopId || 'main';
        const targetShop = shops.find((s) => s.shopId === targetShopId);
        const resolvedOwnerUid = targetShop?.ownerUid || shopOwnerUid;
        payload.shopId = targetShopId;
        if (resolvedOwnerUid) payload.shopOwnerUid = resolvedOwnerUid;
        payload.createdAt = serverTimestamp();
        await addDoc(collection(db, 'categories'), payload).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, 'categories')
        );
      }
      setShowCatModal(false);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessage(err, 'Unable to save category.'));
    } finally {
      setSavingCat(false);
    }
  };

  const adjustStock = async (product: Product, delta: number) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    const nextStock = Math.max(0, product.stock + delta);
    const nextAvailable = nextStock > 0 ? (product.stock === 0 ? true : product.isAvailable) : false;
    const path = `products/${product.id}`;
    setErrorMsg(null);
    setBusyProductId(product.id);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        stock: nextStock,
        isAvailable: nextAvailable,
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update stock.');
    } finally {
      setBusyProductId(null);
    }
  };

  const handleSaveInlineStock = async (product: Product) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    const parsed = Math.floor(Number(inlineStockVal));
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 1000000) {
      setErrorMsg('Stock must be between 0 and 1,000,000.');
      return;
    }
    const nextAvailable = parsed > 0 ? (product.stock === 0 ? true : product.isAvailable) : false;
    const path = `products/${product.id}`;
    setErrorMsg(null);
    setBusyProductId(product.id);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        stock: parsed,
        isAvailable: nextAvailable,
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));
      setInlineStockId(null);
      setStatusMsg(`Updated stock for ${product.name} to ${parsed}${parsed === 0 ? ' (Out of Stock)' : ''}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update stock.');
    } finally {
      setBusyProductId(null);
    }
  };

  const handleSaveInlinePrice = async (product: Product) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady || !firebaseUserUid) {
      setErrorMsg('Connect your verified Google Firebase account before updating product prices.');
      onRequireFirebaseAuth();
      return;
    }
    const hasCategory = Boolean(product.categoryId && categories.some((c) => c.id === product.categoryId));
    if (!hasCategory) {
      setErrorMsg(
        `Cannot update price for "${product.name}": its category (${product.categoryName || product.categoryId || 'missing'}) is missing from Firestore Categories. Edit the product to assign an active category first.`
      );
      return;
    }
    const parsed = Number(inlinePriceVal);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 1000000) {
      setErrorMsg('Price must be between 0 and 1,000,000.');
      return;
    }
    const cleanPrice = Number(parsed.toFixed(2));
    const prevPrice = Number(product.price.toFixed(2));
    const path = `products/${product.id}`;
    setErrorMsg(null);
    setBusyProductId(product.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'products', product.id), {
        price: cleanPrice,
        updatedAt: serverTimestamp(),
      });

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
        if (cleanPrice !== prevPrice) {
          mpUpdate.previousPrice = prevPrice;
        }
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
        if (product.shopId || effectiveShopId) {
          mpCreate.shopId = product.shopId || effectiveShopId;
        }
        if (product.shopOwnerUid || shopOwnerUid) {
          mpCreate.shopOwnerUid = product.shopOwnerUid || shopOwnerUid;
        }
        if (cleanPrice !== prevPrice) {
          mpCreate.previousPrice = prevPrice;
        }
        batch.set(mpRef, mpCreate);
      }

      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, path)
      );
      setInlinePriceId(null);
      setStatusMsg(`Updated market price for ${product.name} to ${formatRupees(cleanPrice)} (synced with Customer App).`);
    } catch (err) {
      setErrorMsg(`Price update failed for ${product.name}: ${formatFirestoreErrorMessage(err, 'Unable to update price.')}`);
    } finally {
      setBusyProductId(null);
    }
  };

  const toggleAvailability = async (product: Product) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    if (product.stock === 0 && !product.isAvailable) {
      setErrorMsg(`"${product.name}" has 0 stock. Increase stock above 0 to mark it available.`);
      return;
    }
    const path = `products/${product.id}`;
    setErrorMsg(null);
    setBusyProductId(product.id);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        isAvailable: !product.isAvailable,
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update availability.');
    } finally {
      setBusyProductId(null);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    const path = `products/${productId}`;
    setErrorMsg(null);
    try {
      if (marketPrices[productId]) {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'products', productId));
        batch.delete(doc(db, 'market_prices', productId));
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        await deleteDoc(doc(db, 'products', productId)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      }
      setConfirmDeleteProductId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete product.');
    }
  };

  const handleDeleteCategory = async (categoryId: string) => {
    if (!isGlobalAdmin) return;
    if (!firebaseReady) {
      onRequireFirebaseAuth();
      return;
    }
    const path = `categories/${categoryId}`;
    setErrorMsg(null);
    try {
      await deleteDoc(doc(db, 'categories', categoryId)).catch((err) =>
        handleFirestoreError(err, OperationType.DELETE, path)
      );
      setConfirmDeleteCategoryId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete category.');
    }
  };

  return (
    <div className="space-y-6 animate-subtle-enter">
      {/* Header & Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 font-display">
            {isGlobalAdmin
              ? 'Store Catalog, Rates & Stock (Admin Control)'
              : 'Kirana Store Catalog (View Only)'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isGlobalAdmin
              ? 'Admin authority to change rates, add or remove stock, and manage categories & products.'
              : 'Rates, stock additions/removals, and catalog items are managed exclusively by Admin.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-slate-100/90 border border-slate-200/70 rounded-xl">
            <button
              type="button"
              onClick={() => setSubTab('products')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg min-h-[36px] whitespace-nowrap transition-all ${
                subTab === 'products' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Products <span className="font-mono text-slate-400">({products.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('categories')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg min-h-[36px] whitespace-nowrap transition-all ${
                subTab === 'categories' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Categories <span className="font-mono text-slate-400">({categories.length})</span>
            </button>
          </div>

          {isGlobalAdmin && (
            <>
              <button
                type="button"
                disabled={seedingKirana}
                onClick={handleLoadKiranaCatalog}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 transition-colors min-h-[42px] whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {seedingKirana ? 'Adding Kirana Items...' : 'Load Kirana Items'}
              </button>

              <button
                type="button"
                onClick={subTab === 'products' ? openNewProductModal : openNewCategoryModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
              >
                {subTab === 'products' ? <Plus className="w-4 h-4" /> : <FolderPlus className="w-4 h-4" />}
                {subTab === 'products' ? 'Add Product' : 'Add Category'}
              </button>
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="p-1 text-emerald-700 hover:text-emerald-950"
            aria-label="Dismiss catalog notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && !showProductModal && !showCatModal && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* PRODUCTS TAB */}
      {subTab === 'products' && (
        <>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search kirana items by name, category, or SKU..."
                className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
              />
            </div>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter by category"
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
            >
              <option value="all">All Categories</option>
              {filteredCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            {isGlobalAdmin && shops.length > 0 && (
              <select
                value={adminShopFilter}
                onChange={(e) => {
                  setAdminShopFilter(e.target.value);
                  setSelectedCategory('all');
                }}
                aria-label="Filter catalog by shop"
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
              >
                <option value="all">All Shops ({products.length})</option>
                {shops.map((s) => (
                  <option key={s.shopId} value={s.shopId}>
                    {s.storeName} ({s.shopId})
                  </option>
                ))}
              </select>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
              <div className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
              <div className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-center text-slate-400 mx-auto mb-3">
                <Package className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-slate-900 font-display">
                {categories.length === 0 ? 'Add Kirana Store Items or Categories' : 'No kirana products in catalog'}
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                {!isGlobalAdmin
                  ? 'Admin has not added products for your shop yet.'
                  : categories.length === 0
                    ? 'Load ready-made Kirana Store staples (Atta, Rice, Dal, Mustard Oil, Masala, Tea, Sugar, Biscuits & Soap) in one click, or create your own category.'
                    : 'Add Kirana store items with pricing, stock counts, and photos synced to Firebase.'}
              </p>
              {isGlobalAdmin && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={seedingKirana}
                    onClick={handleLoadKiranaCatalog}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 min-h-[42px]"
                  >
                    <Sparkles className="w-4 h-4" />
                    {seedingKirana ? 'Loading Kirana Items...' : 'Load Kirana Starter Catalog'}
                  </button>
                  <button
                    type="button"
                    onClick={categories.length === 0 ? openNewCategoryModal : openNewProductModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[42px]"
                  >
                    <Plus className="w-4 h-4" />
                    {categories.length === 0 ? 'Add Custom Category' : 'Add Custom Product'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredProducts.map((product) => {
                const isLowStock = product.stock > 0 && product.stock <= 5;
                return (
                <div
                  key={product.id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-4.5 flex flex-col justify-between gap-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300/80 transition-colors"
                >
                  <div className="flex items-start gap-3.5">
                    {product.imageUrl ? (
                      <img
                        src={product.imageUrl}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200/80 bg-slate-50 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center text-slate-400 shrink-0">
                        <Package className="w-6 h-6" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-bold text-slate-900 truncate">{product.name}</h3>
                      <div className="mt-0.5 text-xs text-slate-500 flex items-center flex-wrap gap-1.5">
                        <span className="truncate">{product.categoryName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 font-medium text-slate-600">{product.unit}</span>
                        {isGlobalAdmin && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px] text-slate-600">
                              {product.shopId || 'main'}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {!isGlobalAdmin ? (
                          <span className="text-base font-bold font-mono tabular-nums text-emerald-700">
                            {formatRupees(product.price)}
                          </span>
                        ) : inlinePriceId === product.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={inlinePriceVal}
                              onChange={(e) => setInlinePriceVal(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveInlinePrice(product);
                                } else if (e.key === 'Escape') {
                                  setInlinePriceId(null);
                                }
                              }}
                              aria-label={`New price for ${product.name}`}
                              className="w-20 px-2 py-0.5 rounded-lg border border-emerald-600 text-xs font-mono focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={busyProductId === product.id}
                              onClick={() => handleSaveInlinePrice(product)}
                              className="p-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                              aria-label="Save price"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlinePriceId(null)}
                              className="p-1 rounded-md text-slate-400 hover:text-slate-700"
                              aria-label="Cancel price edit"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setInlinePriceId(product.id);
                              setInlinePriceVal(product.price.toFixed(2));
                            }}
                            title="Click to edit price quickly"
                            className="inline-flex items-center gap-1 text-base font-bold font-mono tabular-nums text-emerald-700 hover:underline"
                          >
                            <span>{formatRupees(product.price)}</span>
                            <Pencil className="w-3 h-3 text-slate-400" />
                          </button>
                        )}
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={`text-xs font-semibold ${
                            product.stock === 0
                              ? 'text-red-600'
                              : isLowStock
                                ? 'text-amber-700'
                                : product.isAvailable
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                          }`}
                        >
                          {product.stock === 0
                            ? 'Out of Stock'
                            : !product.isAvailable
                              ? 'Hidden'
                              : isLowStock
                                ? 'Low Stock'
                                : 'Available'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Stock & Actions */}
                  {!isGlobalAdmin ? (
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          product.stock === 0
                            ? 'text-red-600'
                            : isLowStock
                              ? 'text-amber-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {product.stock === 0 ? '0 (Out of Stock)' : `${product.stock} in stock`}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Admin Managed · View Only
                      </span>
                    </div>
                  ) : (
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyProductId === product.id || product.stock === 0}
                        onClick={() => adjustStock(product, -1)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                        aria-label="Decrease stock"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      {inlineStockId === product.id ? (
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            value={inlineStockVal}
                            onChange={(e) => setInlineStockVal(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveInlineStock(product);
                              } else if (e.key === 'Escape') {
                                setInlineStockId(null);
                              }
                            }}
                            aria-label={`Set stock for ${product.name}`}
                            className="w-14 px-1.5 py-0.5 rounded-lg border border-emerald-600 text-xs font-mono text-center focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            disabled={busyProductId === product.id}
                            onClick={() => handleSaveInlineStock(product)}
                            className="p-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                            aria-label="Save stock"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setInlineStockId(product.id);
                            setInlineStockVal(String(product.stock));
                          }}
                          title="Click to enter exact stock"
                          className={`px-2 text-xs font-mono tabular-nums font-semibold hover:underline ${
                            product.stock === 0
                              ? 'text-red-600'
                              : isLowStock
                                ? 'text-amber-700'
                                : 'text-slate-900'
                          }`}
                        >
                          {product.stock === 0 ? '0 (Out)' : `${product.stock} in stock`}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyProductId === product.id}
                        onClick={() => adjustStock(product, 1)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                        aria-label="Increase stock"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyProductId === product.id}
                        onClick={() => toggleAvailability(product)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          product.stock > 0 && product.isAvailable
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {product.stock === 0 ? 'Out of Stock' : product.isAvailable ? 'Active' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditProductModal(product)}
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                        aria-label={`Edit ${product.name}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      {confirmDeleteProductId === product.id ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(product.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProductId(product.id)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          aria-label={`Delete ${product.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* CATEGORIES TAB */}
      {subTab === 'categories' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCategories.length === 0 ? (
            <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <p className="text-sm font-semibold text-slate-900">No Kirana store categories yet</p>
              <p className="text-xs text-slate-500 mt-1">
                {!isGlobalAdmin
                  ? 'Admin has not created categories yet.'
                  : 'Create Kirana categories like Atta, Rice & Dal, Cooking Oil & Ghee, Spices & Masala, or Tea & Snacks.'}
              </p>
              {isGlobalAdmin && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={seedingKirana}
                    onClick={handleLoadKiranaCatalog}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4" />
                    {seedingKirana ? 'Loading Kirana Items...' : 'Load Kirana Categories & Items'}
                  </button>
                  <button
                    type="button"
                    onClick={openNewCategoryModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <FolderPlus className="w-4 h-4" />
                    Add Category
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredCategories.map((cat) => (
              <div
                key={cat.id}
                className="group rounded-2xl border border-slate-200/90 bg-white overflow-hidden flex flex-col shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300/80 transition-colors"
              >
                <div className="h-36 bg-slate-100 relative overflow-hidden">
                  {cat.imageUrl ? (
                    <img
                      src={cat.imageUrl}
                      alt={cat.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <ImagePlus className="w-7 h-7" />
                    </div>
                  )}
                </div>
                <div className="p-4 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 truncate">{cat.name}</h3>
                    <div className="text-xs text-slate-500 font-mono truncate">
                      {cat.slug} ·{' '}
                      <span className={cat.isActive ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {cat.isActive ? 'Visible' : 'Hidden'}
                      </span>
                      {isGlobalAdmin ? ` · ${cat.shopId || 'main'}` : ''}
                    </div>
                  </div>
                  {!isGlobalAdmin ? (
                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">View Only</span>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditCategoryModal(cat)}
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                        aria-label={`Edit ${cat.name}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      {confirmDeleteCategoryId === cat.id ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCategoryId(cat.id)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          aria-label={`Delete ${cat.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* PRODUCT MODAL (Admin Only) */}
      {showProductModal && isGlobalAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-lg rounded-2xl bg-white p-6 border border-slate-200 shadow-2xl space-y-4 my-8 animate-subtle-enter"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900 font-display">
                {editingProduct ? 'Edit Kirana Product' : 'Add Kirana Store Product'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close product modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                {errorMsg}
              </div>
            )}

            {!editingProduct && (
              <div>
                <div className="text-xs font-semibold text-slate-600 mb-1.5">
                  Quick-fill Kirana Item
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {KIRANA_STARTER_PRODUCTS.slice(0, 8).map((preset) => (
                    <button
                      key={preset.sku}
                      type="button"
                      onClick={() => applyKiranaPresetToForm(preset)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-800 transition-colors"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {isGlobalAdmin && !editingProduct && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Target Shop ID</label>
                  <select
                    value={pTargetShopId}
                    onChange={(e) => setPTargetShopId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                  >
                    <option value="main">Default Storefront (main)</option>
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

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Chakki Fresh Wheat Atta"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  required
                  value={pCategoryId}
                  onChange={(e) => setPCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                >
                  <option value="" disabled>Select category</option>
                  {(isGlobalAdmin ? categories : filteredCategories).map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}{isGlobalAdmin ? ` (${cat.shopId || 'main'})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unit / Weight</label>
                <input
                  type="text"
                  required
                  value={pUnit}
                  onChange={(e) => setPUnit(e.target.value)}
                  placeholder="5 kg"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Price (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={pPrice}
                  onChange={(e) => setPPrice(e.target.value)}
                  placeholder="220.00"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Stock Quantity</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={pStock}
                  onChange={(e) => setPStock(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Product Photo (Up to 5 MB / 5 MP+ Supported)
                </label>
                <div className="flex items-center gap-2.5">
                  {pImageUrl ? (
                    <img
                      src={pImageUrl}
                      alt={pName || 'Product preview'}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                      <ImagePlus className="w-4 h-4" />
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer min-h-[42px] whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    Upload Photo (5 MB)
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleStorageUpload(file, 'products', setPImageUrl);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <input
                    type="text"
                    value={pImageUrl}
                    onChange={(e) => setPImageUrl(e.target.value)}
                    placeholder="Or paste image URL"
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px] min-w-0"
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  5 MB upload space ready · Large 5 MP+ phone camera photos (like rice photos) are auto-optimized cleanly.
                </p>
                {uploadProgress !== null && (
                  <div className="mt-1.5 text-xs text-emerald-700 font-mono">
                    Uploading photo: {uploadProgress}%
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">SKU (Optional)</label>
                <input
                  type="text"
                  value={pSku}
                  onChange={(e) => setPSku(e.target.value)}
                  placeholder="KIR-101"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pAvailable}
                    onChange={(e) => setPAvailable(e.target.checked)}
                    className="w-4 h-4 rounded accent-emerald-600"
                  />
                  Mark as Available
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 min-h-[40px]"
              >
                {savingProduct ? 'Saving...' : editingProduct ? 'Update Product' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CATEGORY MODAL (Admin Only) */}
      {showCatModal && isGlobalAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
          <form
            onSubmit={handleSaveCategory}
            className="w-full max-w-md rounded-2xl bg-white p-6 border border-slate-200 shadow-2xl space-y-4 animate-subtle-enter"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900 font-display">
                {editingCategory ? 'Edit Category' : 'Add Kirana Category'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close category modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                {errorMsg}
              </div>
            )}

            {!editingCategory && (
              <div>
                <div className="text-xs font-semibold text-slate-600 mb-1.5">
                  Quick-fill Category Option
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {KIRANA_STARTER_CATEGORIES.map((preset) => (
                    <button
                      key={preset.slug}
                      type="button"
                      onClick={() => applyCategoryPresetToForm(preset)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                        cSlug === preset.slug
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 font-semibold'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-800'
                      }`}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isGlobalAdmin && !editingCategory && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Target Shop ID</label>
                <select
                  value={cTargetShopId}
                  onChange={(e) => setCTargetShopId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                >
                  <option value="main">Default Storefront (main)</option>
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category Name</label>
              <input
                type="text"
                required
                value={cName}
                onChange={(e) => {
                  setCName(e.target.value);
                  if (!editingCategory) {
                    setCSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
                  }
                }}
                placeholder="Atta, Rice & Dal"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Description (Optional)</label>
              <input
                type="text"
                maxLength={300}
                value={cDescription}
                onChange={(e) => setCDescription(e.target.value)}
                placeholder="e.g., Fresh milk, curd, paneer, bread, and eggs"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Slug</label>
                <input
                  type="text"
                  required
                  value={cSlug}
                  onChange={(e) => setCSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                  placeholder="atta-rice-dal"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sort Order</label>
                <input
                  type="number"
                  min="0"
                  value={cSortOrder}
                  onChange={(e) => setCSortOrder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category Image</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {CURATED_CATEGORY_IMAGES.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => setCImageUrl(preset.url)}
                    className={`px-2.5 py-1 rounded-lg text-xs border ${
                      cImageUrl === preset.url
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800 font-semibold'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer min-h-[40px] whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  Upload (5 MB)
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleStorageUpload(file, 'categories', setCImageUrl);
                      e.target.value = '';
                    }}
                  />
                </label>
                <input
                  type="text"
                  value={cImageUrl}
                  onChange={(e) => setCImageUrl(e.target.value)}
                  placeholder="Image URL"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[40px]"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={cActive}
                onChange={(e) => setCActive(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-600"
              />
              Visible in Customer App
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCat}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 min-h-[40px]"
              >
                {savingCat ? 'Saving...' : editingCategory ? 'Update Category' : 'Save Category'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
