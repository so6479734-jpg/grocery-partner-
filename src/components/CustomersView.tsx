import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { formatRupees } from '../lib/currency';
import { FIREBASE_META } from '../lib/firebase';
import type { Customer, Order } from '../types';

interface CustomersViewProps {
  customers: Customer[];
  orders: Order[];
  loading: boolean;
}

interface MergedCustomer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address: string;
  orders: Order[];
  totalSpent: number;
  lastOrderAt?: Date;
}

export const CustomersView: React.FC<CustomersViewProps> = ({ customers, orders, loading }) => {
  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<MergedCustomer | null>(null);

  const mergedCustomers = useMemo<MergedCustomer[]>(() => {
    const map = new Map<string, MergedCustomer>();

    for (const c of customers) {
      map.set(c.uid || c.id, {
        id: c.uid || c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        address: c.address,
        orders: [],
        totalSpent: 0,
        lastOrderAt: c.lastOrderAt,
      });
    }

    for (const o of orders) {
      const key = o.customerId || o.customerPhone;
      const existing = map.get(key);
      const isValidSale = o.status !== 'cancelled' && o.status !== 'rejected';
      if (existing) {
        existing.orders.push(o);
        if (isValidSale) existing.totalSpent += Number(o.totalAmount) || 0;
        if (!existing.lastOrderAt || o.createdAt > existing.lastOrderAt) {
          existing.lastOrderAt = o.createdAt;
        }
        if (!existing.address && o.deliveryAddress) existing.address = o.deliveryAddress;
      } else {
        map.set(key, {
          id: key,
          name: o.customerName,
          phone: o.customerPhone,
          address: o.deliveryAddress,
          orders: [o],
          totalSpent: isValidSale ? Number(o.totalAmount) || 0 : 0,
          lastOrderAt: o.createdAt,
        });
      }
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter((c) => {
        if (!q) return true;
        return (
          c.id.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.lastOrderAt?.getTime() || 0) - (a.lastOrderAt?.getTime() || 0));
  }, [customers, orders, search]);

  return (
    <div className="space-y-6 animate-subtle-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 font-display">Customers Directory</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            View customer IDs, contact details, addresses, and order history.{' '}
            <span className="font-mono text-slate-600">Project ID: {FIREBASE_META.projectId}</span>
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer name, phone..."
            className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors min-h-[44px]"
          />
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-24 rounded-2xl bg-slate-100 animate-pulse" />
          <div className="h-24 rounded-2xl bg-slate-100 animate-pulse" />
        </div>
      ) : mergedCustomers.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-center text-slate-400 mx-auto mb-3">
            <Users className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900 font-display">No customer records yet</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
            Customer profiles and order histories appear automatically as orders arrive from your Customer Grocery App.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200/90 bg-white divide-y divide-slate-100 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {mergedCustomers.map((customer) => (
            <div
              key={customer.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
            >
              <button
                type="button"
                onClick={() => setSelectedCustomer(customer)}
                className="text-left flex-1 min-w-0 group"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 group-hover:text-emerald-700 transition-colors">
                    {customer.name}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-xs font-mono text-slate-600">{customer.phone}</span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 truncate">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{customer.address}</span>
                </div>
                <div className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>Customer ID: {customer.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {customer.orders.length} order{customer.orders.length === 1 ? '' : 's'} · Total Spent{' '}
                    <span className="text-emerald-700 font-semibold">{formatRupees(customer.totalSpent)}</span>
                  </span>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={`tel:${customer.phone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
                >
                  <Phone className="w-3.5 h-3.5 text-emerald-600" />
                  Call
                </a>
                <a
                  href={`sms:${customer.phone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                  SMS
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(customer)}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 border border-emerald-200/70 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors min-h-[40px]"
                >
                  History
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Customer Detail & Order History Drawer */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-[2px]">
          <div className="w-full max-w-md bg-white h-full overflow-y-auto p-6 border-l border-slate-200 shadow-2xl space-y-6 animate-subtle-enter">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-display">{selectedCustomer.name}</h3>
                  <div className="text-xs font-mono text-slate-500">{selectedCustomer.phone}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close customer drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <div className="text-xs font-semibold text-slate-500">Customer ID</div>
                <div className="mt-1 font-mono text-xs text-slate-800 break-all">{selectedCustomer.id}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Firebase Project ID</div>
                <div className="mt-1 font-mono text-xs text-slate-800 break-all">{FIREBASE_META.projectId}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Delivery Address</div>
                <div className="mt-1 text-slate-800">{selectedCustomer.address}</div>
              </div>
              {selectedCustomer.email && (
                <div>
                  <div className="text-xs font-semibold text-slate-500">Email</div>
                  <div className="mt-1 text-slate-800">{selectedCustomer.email}</div>
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <a
                  href={`tel:${selectedCustomer.phone}`}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors min-h-[42px]"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Call Customer
                </a>
                <a
                  href={`sms:${selectedCustomer.phone}`}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[42px]"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Send Message
                </a>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100">
              <h4 className="text-sm font-bold text-slate-900 mb-3 font-display">
                Order History ({selectedCustomer.orders.length})
              </h4>
              {selectedCustomer.orders.length === 0 ? (
                <p className="text-xs text-slate-500">No orders linked to this customer yet.</p>
              ) : (
                <div className="space-y-3">
                  {selectedCustomer.orders.map((ord) => (
                    <div key={ord.id} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-900">{ord.orderNumber}</span>
                        <span className="font-mono font-bold text-emerald-700">{formatRupees(ord.totalAmount)}</span>
                      </div>
                      <div className="text-xs text-slate-500 flex items-center justify-between">
                        <span className="capitalize">{ord.status.replace(/_/g, ' ')}</span>
                        <span className="font-mono tabular-nums">{ord.createdAt.toLocaleDateString()}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
