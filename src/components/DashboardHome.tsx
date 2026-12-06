import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Check,
  Clock,
  Inbox,
  TrendingUp,
  X,
} from 'lucide-react';
import { formatRupees } from '../lib/currency';
import type { NavTab, Order, OrderStatus } from '../types';

interface DashboardHomeProps {
  orders: Order[];
  loadingOrders: boolean;
  isGlobalAdmin?: boolean;
  onNavigateTab: (tab: NavTab) => void;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;
}

type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export const DashboardHome: React.FC<DashboardHomeProps> = ({
  orders,
  loadingOrders,
  isGlobalAdmin = false,
  onNavigateTab,
  onUpdateOrderStatus,
}) => {
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('daily');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    let newCount = 0;
    let pendingCount = 0;
    let acceptedCount = 0;
    let preparingCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;
    let todaysSales = 0;
    let totalRevenue = 0;

    for (const o of orders) {
      if (o.status === 'new') newCount++;
      else if (o.status === 'pending') pendingCount++;
      else if (o.status === 'accepted') acceptedCount++;
      else if (o.status === 'preparing') preparingCount++;
      else if (o.status === 'completed' || o.status === 'delivered') completedCount++;
      else if (o.status === 'cancelled' || o.status === 'rejected') cancelledCount++;

      const isCanceled = o.status === 'cancelled' || o.status === 'rejected';
      if (!isCanceled) {
        totalRevenue += Number(o.totalAmount) || 0;
        if (o.createdAt.getTime() >= startOfToday) {
          todaysSales += Number(o.totalAmount) || 0;
        }
      }
    }

    return {
      totalOrders: orders.length,
      newCount,
      pendingCount,
      acceptedCount,
      preparingCount,
      completedCount,
      cancelledCount,
      todaysSales,
      totalRevenue,
    };
  }, [orders]);

  const incomingQueue = useMemo(
    () => orders.filter((o) => o.status === 'new' || o.status === 'pending').slice(0, 5),
    [orders]
  );

  const reportData = useMemo(() => {
    const now = new Date();
    const buckets: { label: string; revenue: number; orders: number; cancelled: number }[] = [];

    if (reportPeriod === 'daily') {
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const start = d.getTime();
        const end = start + 86400000;
        const label = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
        let revenue = 0;
        let count = 0;
        let cancelled = 0;
        for (const o of orders) {
          const t = o.createdAt.getTime();
          if (t >= start && t < end) {
            count++;
            if (o.status === 'cancelled' || o.status === 'rejected') cancelled++;
            else revenue += Number(o.totalAmount) || 0;
          }
        }
        buckets.push({ label, revenue: Number(revenue.toFixed(2)), orders: count, cancelled });
      }
    } else if (reportPeriod === 'weekly') {
      for (let w = 7; w >= 0; w--) {
        const weekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - w * 7 + 1).getTime();
        const weekStart = weekEnd - 7 * 86400000;
        const label = `Wk ${8 - w}`;
        let revenue = 0;
        let count = 0;
        let cancelled = 0;
        for (const o of orders) {
          const t = o.createdAt.getTime();
          if (t >= weekStart && t < weekEnd) {
            count++;
            if (o.status === 'cancelled' || o.status === 'rejected') cancelled++;
            else revenue += Number(o.totalAmount) || 0;
          }
        }
        buckets.push({ label, revenue: Number(revenue.toFixed(2)), orders: count, cancelled });
      }
    } else {
      for (let m = 5; m >= 0; m--) {
        const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
        const start = d.getTime();
        const nextMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
        const label = d.toLocaleDateString(undefined, { month: 'short' });
        let revenue = 0;
        let count = 0;
        let cancelled = 0;
        for (const o of orders) {
          const t = o.createdAt.getTime();
          if (t >= start && t < nextMonth) {
            count++;
            if (o.status === 'cancelled' || o.status === 'rejected') cancelled++;
            else revenue += Number(o.totalAmount) || 0;
          }
        }
        buckets.push({ label, revenue: Number(revenue.toFixed(2)), orders: count, cancelled });
      }
    }
    return buckets;
  }, [orders, reportPeriod]);

  const periodTotals = useMemo(() => {
    return reportData.reduce(
      (acc, cur) => ({
        revenue: acc.revenue + cur.revenue,
        orders: acc.orders + cur.orders,
        cancelled: acc.cancelled + cur.cancelled,
      }),
      { revenue: 0, orders: 0, cancelled: 0 }
    );
  }, [reportData]);

  const handleQuickAction = async (orderId: string, status: OrderStatus) => {
    setBusyOrderId(orderId);
    try {
      await onUpdateOrderStatus(orderId, status);
    } finally {
      setBusyOrderId(null);
    }
  };

  const kpiCards = [
    { label: 'Total Orders', value: metrics.totalOrders.toString(), tone: 'text-slate-900' },
    { label: 'New Orders', value: metrics.newCount.toString(), tone: 'text-green-700' },
    { label: 'Pending Orders', value: metrics.pendingCount.toString(), tone: 'text-amber-700' },
    { label: 'Accepted Orders', value: metrics.acceptedCount.toString(), tone: 'text-slate-900' },
    { label: 'Preparing Orders', value: metrics.preparingCount.toString(), tone: 'text-slate-900' },
    { label: 'Completed Orders', value: metrics.completedCount.toString(), tone: 'text-green-700' },
    { label: 'Cancelled Orders', value: metrics.cancelledCount.toString(), tone: 'text-red-700' },
    { label: "Today's Total Sales", value: formatRupees(metrics.todaysSales), tone: 'text-green-700' },
  ];

  return (
    <div className="space-y-8">
      {/* KPI Grid */}
      <section aria-labelledby="overview-heading">
        <div className="flex items-center justify-between mb-4">
          <h2 id="overview-heading" className="text-lg font-bold text-slate-900">
            {isGlobalAdmin ? 'Platform Oversight Overview (View Only)' : 'Store Overview'}
          </h2>
          <button
            type="button"
            onClick={() => onNavigateTab('orders')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-700 hover:text-green-800 whitespace-nowrap"
          >
            View All Orders
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          {kpiCards.map((card) => (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col justify-between"
            >
              <span className="text-xs font-medium text-slate-500">{card.label}</span>
              <span className={`mt-2 text-2xl font-bold font-mono tabular-nums ${card.tone}`}>
                {loadingOrders ? '—' : card.value}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Live Incoming Order Queue */}
      <section aria-labelledby="incoming-heading" className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 id="incoming-heading" className="text-base font-bold text-slate-900">
              {isGlobalAdmin ? 'Live Order Requests (View-Only Monitor)' : 'Incoming Order Queue'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isGlobalAdmin
                ? 'Monitor incoming customer order requests across all shops. Only the Shop Owner can accept or reject orders.'
                : 'Orders placed in your Customer Grocery App appear here automatically in real time.'}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
            {incomingQueue.length} waiting
          </span>
        </div>

        {loadingOrders ? (
          <div className="py-8 space-y-3">
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : incomingQueue.length === 0 ? (
          <div className="py-10 text-center">
            <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400 mx-auto mb-3">
              <Inbox className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-slate-900">No incoming orders waiting</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Real customer orders from the shared Firestore <code className="font-mono">orders</code> collection will trigger an alert sound and appear here immediately.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {incomingQueue.map((order) => (
              <div
                key={order.id}
                className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                    <span className="font-mono">{order.orderNumber}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span>{order.customerName}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-green-700">{formatRupees(order.totalAmount)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{order.itemCount} item{order.itemCount === 1 ? '' : 's'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{order.paymentMethod}</span>
                    {isGlobalAdmin && (order.shopName || order.shopId) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700">{order.shopName || order.shopId}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {order.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>

                {isGlobalAdmin ? (
                  <span className="text-xs font-semibold text-slate-500 bg-slate-100 px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0">
                    Shop Owner Action Only
                  </span>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyOrderId === order.id}
                      onClick={() => handleQuickAction(order.id, 'rejected')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={busyOrderId === order.id}
                      onClick={() => handleQuickAction(order.id, 'accepted')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept Order
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sales & Revenue Reports */}
      <section aria-labelledby="sales-heading" className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-green-600" />
              <h2 id="sales-heading" className="text-base font-bold text-slate-900">
                Sales & Revenue Reports
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Live revenue breakdown excluding rejected and cancelled orders.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
            {(['daily', 'weekly', 'monthly'] as ReportPeriod[]).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setReportPeriod(period)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg capitalize transition-colors min-h-[36px] whitespace-nowrap ${
                  reportPeriod === period
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {period}
              </button>
            ))}
          </div>
        </div>

        {/* Summary Row */}
        <div className="grid grid-cols-3 gap-4 py-4 border-b border-slate-100">
          <div>
            <div className="text-xs text-slate-500">Period Revenue</div>
            <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-green-700 mt-0.5">
              {formatRupees(periodTotals.revenue)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Period Orders</div>
            <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {periodTotals.orders}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Cancelled / Rejected</div>
            <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-red-700 mt-0.5">
              {periodTotals.cancelled}
            </div>
          </div>
        </div>

        {/* Chart */}
        <div className="h-64 pt-5">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={reportData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="salesGreen" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#16a34a" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#16a34a" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `₹${v}`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '12px',
                  fontSize: '12px',
                }}
                formatter={(value, name) =>
                  name === 'revenue'
                    ? [formatRupees(Number(value ?? 0)), 'Revenue']
                    : [Number(value ?? 0), String(name ?? '')]
                }
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="#16a34a"
                strokeWidth={2.2}
                fillOpacity={1}
                fill="url(#salesGreen)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>All-time Total Revenue: <strong className="font-mono tabular-nums text-slate-900">{formatRupees(metrics.totalRevenue)}</strong></span>
          <span>All-time Total Orders: <strong className="font-mono tabular-nums text-slate-900">{metrics.totalOrders}</strong></span>
        </div>
      </section>
    </div>
  );
};
