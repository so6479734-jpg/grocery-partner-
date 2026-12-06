import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import {
  Check,
  ChefHat,
  Clock,
  CreditCard,
  Inbox,
  MapPin,
  PackageCheck,
  Phone,
  Search,
  ShoppingBag,
  Truck,
  X,
} from 'lucide-react';
import { formatRupees } from '../lib/currency';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { Order, OrderItem, OrderStatus, Shop } from '../types';

interface OrdersViewProps {
  orders: Order[];
  loading: boolean;
  isGlobalAdmin?: boolean;
  shops?: Shop[];
  activeShopId?: string;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;
}

const STATUS_TABS: { key: 'all' | OrderStatus; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'New' },
  { key: 'pending', label: 'Pending' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_delivery', label: 'Ready' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'rejected', label: 'Rejected' },
];

const STATUS_LABEL: Record<
  OrderStatus,
  { text: string; colorClass: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  new: {
    text: 'New Order',
    colorClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    icon: Clock,
  },
  pending: {
    text: 'Pending',
    colorClass: 'text-amber-700',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
    icon: Clock,
  },
  accepted: {
    text: 'Accepted',
    colorClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    icon: Check,
  },
  preparing: {
    text: 'Preparing',
    colorClass: 'text-amber-700',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
    icon: ChefHat,
  },
  ready_for_delivery: {
    text: 'Ready for Delivery',
    colorClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    icon: PackageCheck,
  },
  out_for_delivery: {
    text: 'Out for Delivery',
    colorClass: 'text-emerald-800',
    badgeClass: 'bg-emerald-100/80 text-emerald-900 border-emerald-300/70',
    icon: Truck,
  },
  delivered: {
    text: 'Delivered',
    colorClass: 'text-emerald-800',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    icon: Check,
  },
  completed: {
    text: 'Order Completed',
    colorClass: 'text-slate-800',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
    icon: Check,
  },
  rejected: {
    text: 'Rejected',
    colorClass: 'text-red-700',
    badgeClass: 'bg-red-50 text-red-700 border-red-200/80',
    icon: X,
  },
  cancelled: {
    text: 'Cancelled',
    colorClass: 'text-red-700',
    badgeClass: 'bg-red-50 text-red-700 border-red-200/80',
    icon: X,
  },
};

export const OrdersView: React.FC<OrdersViewProps> = ({
  orders,
  loading,
  isGlobalAdmin = false,
  shops = [],
  onUpdateOrderStatus,
}) => {
  const [filter, setFilter] = useState<'all' | OrderStatus>('all');
  const [shopFilter, setShopFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [subcollectionItems, setSubcollectionItems] = useState<Record<string, OrderItem[]>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Load /orders/{orderId}/items subcollection for orders without inline items array
  useEffect(() => {
    let active = true;
    const missing = orders.filter((o) => (!o.items || o.items.length === 0) && !subcollectionItems[o.id]);
    if (missing.length === 0) return;

    Promise.all(
      missing.slice(0, 20).map(async (order) => {
        const itemsPath = `orders/${order.id}/items`;
        try {
          const snap = await getDocs(collection(db, 'orders', order.id, 'items'));
          const items: OrderItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              productId: String(data.productId || d.id),
              productName: String(data.productName || data.name || data.title || 'Grocery Item'),
              productImage:
                typeof data.productImage === 'string'
                  ? data.productImage
                  : typeof data.image === 'string'
                    ? data.image
                    : typeof data.imageUrl === 'string'
                      ? data.imageUrl
                      : undefined,
              quantity: Number(data.quantity ?? data.qty ?? 1),
              price: Number(data.price ?? data.unitPrice ?? 0),
            };
          });
          return { orderId: order.id, items };
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, itemsPath);
        }
      })
    )
      .then((results) => {
        if (!active) return;
        setSubcollectionItems((prev) => {
          const next = { ...prev };
          for (const r of results) {
            if (r) next[r.orderId] = r.items;
          }
          return next;
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [orders, subcollectionItems]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (isGlobalAdmin && shopFilter !== 'all' && (order.shopId || 'main') !== shopFilter) {
        return false;
      }
      if (filter !== 'all' && order.status !== filter) return false;
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q) ||
        order.customerId.toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        order.customerPhone.toLowerCase().includes(q) ||
        (order.shopName || '').toLowerCase().includes(q)
      );
    });
  }, [orders, filter, shopFilter, search, isGlobalAdmin]);

  const runAction = async (orderId: string, nextStatus: OrderStatus, reason?: string) => {
    if (isGlobalAdmin) return;
    setBusyId(orderId);
    try {
      await onUpdateOrderStatus(orderId, nextStatus, reason);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || isGlobalAdmin) return;
    await runAction(rejectTarget.id, 'rejected', rejectReason.trim() || 'Rejected by store owner');
    setRejectTarget(null);
    setRejectReason('');
  };

  return (
    <div className="space-y-6 animate-subtle-enter">
      {/* Header & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 font-display">
            {isGlobalAdmin ? 'Real-Time Orders Monitor (View Only)' : 'Real-Time Orders'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isGlobalAdmin
              ? 'Monitor real-time order requests across all shops. Accepting, rejecting, and dispatching orders belong exclusively to each Shop Owner.'
              : 'Accept, prepare, dispatch, and complete orders synchronized with your Customer App.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 w-full sm:w-auto">
          {isGlobalAdmin && shops.length > 0 && (
            <select
              value={shopFilter}
              onChange={(e) => setShopFilter(e.target.value)}
              aria-label="Filter orders by shop"
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
            >
              <option value="all">All Shops ({orders.length})</option>
              {shops.map((s) => (
                <option key={s.shopId} value={s.shopId}>
                  {s.storeName} ({s.shopId})
                </option>
              ))}
            </select>
          )}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, name, phone..."
              className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
            />
          </div>
        </div>
      </div>

      {/* Status Filter Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {STATUS_TABS.map((tab) => {
          const count =
            tab.key === 'all' ? orders.length : orders.filter((o) => o.status === tab.key).length;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all whitespace-nowrap shrink-0 min-h-[40px] ${
                filter === tab.key
                  ? 'bg-[#0D241C] border-[#0D241C] text-white shadow-sm'
                  : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              {tab.label}{' '}
              <span className={`font-mono tabular-nums ${filter === tab.key ? 'text-emerald-300' : 'text-slate-400'}`}>
                ({count})
              </span>
            </button>
          );
        })}
      </div>

      {/* Order List */}
      {loading ? (
        <div className="space-y-4">
          <div className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
          <div className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-center text-slate-400 mx-auto mb-3">
            <Inbox className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900 font-display">
            {orders.length === 0 ? 'Waiting for Customer Orders' : 'No matching orders'}
          </h3>
          <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto leading-relaxed">
            {orders.length === 0
              ? 'No demo or fake orders are preloaded. When a customer places an order in your Customer Grocery App, it will stream into this screen with an audio chime and notification.'
              : 'Try switching the status tab or clearing your search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => {
            const lineItems =
              order.items && order.items.length > 0 ? order.items : subcollectionItems[order.id] || [];
            const statusMeta = STATUS_LABEL[order.status] || {
              text: order.status,
              colorClass: 'text-slate-700',
              badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
              icon: Clock,
            };
            const StatusIcon = statusMeta.icon;
            const isBusy = busyId === order.id;

            return (
              <article
                key={order.id}
                className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden transition-colors hover:border-slate-300"
              >
                {/* Top Order Metadata */}
                <div className="bg-slate-50/70 px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-bold font-mono text-slate-900">{order.orderNumber}</span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                        {statusMeta.text}
                      </span>
                      {(order.shopName || order.shopId) && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-xs font-medium text-slate-700">
                            {order.shopName || order.shopId}
                          </span>
                        </>
                      )}
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-500 font-mono tabular-nums">
                        {order.createdAt.toLocaleDateString()} at{' '}
                        {order.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{order.customerName}</span>
                        <a
                          href={`tel:${order.customerPhone}`}
                          className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-mono font-medium"
                        >
                          <Phone className="w-3 h-3" />
                          {order.customerPhone}
                        </a>
                        {order.customerId && (
                          <span className="font-mono text-[11px] text-slate-500">
                            ID: {order.customerId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{order.paymentMethod}</span>
                      </div>
                      <div className="flex items-start gap-1.5 sm:col-span-2">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{order.deliveryAddress}</span>
                      </div>
                    </div>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <div className="text-[11px] font-medium text-slate-500">Total Amount</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                      {formatRupees(order.totalAmount)}
                    </div>
                  </div>
                </div>

                {/* Line Items & Notes */}
                <div className="p-5 space-y-4">
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-500">
                      Ordered Items ({lineItems.length > 0 ? lineItems.length : order.itemCount})
                    </div>
                    {lineItems.length === 0 ? (
                      <div className="text-xs text-slate-500">
                        {order.itemCount} item{order.itemCount === 1 ? '' : 's'} attached to order
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-100 bg-slate-50/40 divide-y divide-slate-100 px-3.5">
                        {lineItems.map((item, idx) => (
                          <div key={`${item.productId}-${idx}`} className="py-2.5 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              {item.productImage ? (
                                <img
                                  src={item.productImage}
                                  alt={item.productName}
                                  referrerPolicy="no-referrer"
                                  className="w-11 h-11 rounded-xl object-cover border border-slate-200/80 shrink-0"
                                />
                              ) : (
                                <div className="w-11 h-11 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-slate-400 shrink-0">
                                  <ShoppingBag className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 truncate">
                                  {item.productName}
                                </div>
                                <div className="text-xs text-slate-500 font-mono tabular-nums">
                                  Qty: {item.quantity} × {formatRupees(item.price)}
                                </div>
                              </div>
                            </div>
                            <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 shrink-0">
                              {formatRupees(item.quantity * item.price)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {order.notes && (
                    <div className="text-xs text-slate-700 bg-amber-50/60 border border-amber-200/70 rounded-xl px-3.5 py-2.5">
                      <strong>Customer Note:</strong> {order.notes}
                    </div>
                  )}

                  {order.rejectionReason && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200/80 rounded-xl px-3.5 py-2.5">
                      <strong>Rejection Reason:</strong> {order.rejectionReason}
                    </div>
                  )}

                  {/* Working Fulfillment Action Buttons (Shop Owner Only) */}
                  {isGlobalAdmin ? (
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        Handled by Shop Owner ({order.shopName || order.shopId || 'Shop'}) · View-Only Monitoring
                      </span>
                      <span className={`font-semibold ${statusMeta.colorClass}`}>
                        Status: {statusMeta.text}
                      </span>
                    </div>
                  ) : (
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {(order.status === 'new' || order.status === 'pending') && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'accepted')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Accept Order
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectTarget(order);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              Reject Order
                            </button>
                          </>
                        )}

                        {order.status === 'accepted' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'preparing')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
                            >
                              <ChefHat className="w-3.5 h-3.5" />
                              Start Preparing
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'out_for_delivery')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              Out for Delivery
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'delivered')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Mark Delivered
                            </button>
                          </>
                        )}

                        {order.status === 'preparing' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'out_for_delivery')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              Out for Delivery
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'ready_for_delivery')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <PackageCheck className="w-3.5 h-3.5" />
                              Ready for Delivery
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'delivered')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Mark Delivered
                            </button>
                          </>
                        )}

                        {order.status === 'ready_for_delivery' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'out_for_delivery')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              Out for Delivery
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'delivered')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Mark Delivered
                            </button>
                          </>
                        )}

                        {order.status === 'out_for_delivery' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'delivered')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Mark Delivered
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(order.id, 'completed')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors min-h-[42px] whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Order Completed
                            </button>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label
                          htmlFor={`status-select-${order.id}`}
                          className="text-[11px] font-medium text-slate-500"
                        >
                          Status:
                        </label>
                        <select
                          id={`status-select-${order.id}`}
                          disabled={isBusy}
                          value={order.status}
                          onChange={(e) => {
                            const next = e.target.value as OrderStatus;
                            if (next === 'rejected') {
                              setRejectTarget(order);
                              setRejectReason('');
                            } else {
                              runAction(order.id, next);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[38px]"
                        >
                          <option value="new">New</option>
                          <option value="pending">Pending</option>
                          <option value="accepted">Accepted</option>
                          <option value="preparing">Preparing</option>
                          <option value="ready_for_delivery">Ready for Delivery</option>
                          <option value="out_for_delivery">Out for Delivery</option>
                          <option value="delivered">Delivered</option>
                          <option value="completed">Completed</option>
                          <option value="rejected">Rejected</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && !isGlobalAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-2xl bg-white p-6 border border-slate-200 shadow-2xl space-y-4 animate-subtle-enter"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 font-display">
                Reject Order {rejectTarget.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close reject modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Reason shown to customer
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Item temporarily out of stock"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectTarget.id}
                className="px-4 py-2 rounded-xl bg-red-600 text-xs font-semibold text-white hover:bg-red-700 min-h-[40px]"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
