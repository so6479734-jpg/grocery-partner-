export type OrderStatus =
  | 'new'
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready_for_delivery'
  | 'out_for_delivery'
  | 'delivered'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export interface Shop {
  id: string;
  shopId: string;
  ownerUid: string;
  storeName: string;
  area?: string;
  isOpen: boolean;
  acceptingOrders: boolean;
  isActive: boolean;
  isBlacklisted?: boolean;
  deliveryFee: number;
  freeDeliveryAbove: number;
  minOrderAmount: number;
  autoHideOutOfStock: boolean;
  orderSoundEnabled: boolean;
  announcement?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface BlacklistedShop {
  id: string;
  shopId: string;
  reason?: string;
  active: boolean;
  blacklistedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItem {
  id?: string;
  productId: string;
  productName: string;
  productImage?: string;
  quantity: number;
  price: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  shopId?: string;
  shopName?: string;
  shopOwnerUid?: string;
  idempotencyKey?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  deliveryFee?: number;
  totalAmount: number;
  paymentMethod: string;
  paymentStatus?: 'pending' | 'paid' | 'refunded';
  stockDeducted?: boolean;
  status: OrderStatus;
  itemCount: number;
  items?: OrderItem[];
  notes?: string;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  id: string;
  shopId?: string;
  shopOwnerUid?: string;
  name: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Product {
  id: string;
  shopId?: string;
  shopOwnerUid?: string;
  name: string;
  categoryId: string;
  categoryName: string;
  description?: string;
  price: number;
  unit: string;
  stock: number;
  isAvailable: boolean;
  imageUrl?: string;
  sku?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MarketPrice {
  id: string;
  productId: string;
  shopId?: string;
  shopOwnerUid?: string;
  productName: string;
  unit: string;
  price: number;
  previousPrice?: number;
  currency: string;
  isActive: boolean;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CartItem {
  productId: string;
  shopId: string;
  productName: string;
  unit: string;
  price: number;
  quantity: number;
  imageUrl?: string;
  maxStock: number;
  isAvailable: boolean;
}

export interface Customer {
  id: string;
  uid: string;
  name: string;
  phone: string;
  email?: string;
  address: string;
  totalOrders: number;
  totalSpent: number;
  lastOrderAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminAccount {
  id: number;
  userId: string;
  fullName: string;
  email: string;
  mobile: string;
  storeName: string;
  shopId: string;
  hasAdminKey?: boolean;
  hasShopKey?: boolean;
  role: string;
  createdAt: number;
}

export interface AdminNotification {
  id: string;
  shopId?: string;
  shopOwnerUid?: string;
  orderId: string;
  orderNumber: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: Date;
}

export interface StoreSettings {
  id: string;
  storeName: string;
  storeOpen: boolean;
  acceptingOrders: boolean;
  deliveryFee: number;
  freeDeliveryAbove: number;
  minOrderAmount: number;
  autoHideOutOfStock: boolean;
  orderSoundEnabled: boolean;
  announcement: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type NavTab = 'home' | 'orders' | 'products' | 'customers' | 'profile' | 'admin';
