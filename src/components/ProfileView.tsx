import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Bell,
  CheckCircle2,
  Copy,
  Database,
  KeyRound,
  Lock,
  LogOut,
  Save,
  Shield,
  Smartphone,
  Store,
  Volume2,
} from 'lucide-react';
import { authApi, type ApiError } from '../lib/api';
import { db, FIREBASE_META, registerPushNotifications, signInWithGoogleWorkspace } from '../lib/firebase';
import { playOrderAlertChime } from '../lib/soundAlert';
import type { AdminAccount, Shop } from '../types';

interface ProfileViewProps {
  account: AdminAccount;
  sessionToken: string;
  firebaseUser: FirebaseUser | null;
  activeShopId: string;
  currentShop: Shop | null;
  isGlobalAdmin: boolean;
  onAccountUpdated: (updated: AdminAccount) => void;
  onLogout: () => Promise<void>;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  account,
  sessionToken,
  firebaseUser,
  activeShopId,
  currentShop,
  isGlobalAdmin,
  onAccountUpdated,
  onLogout,
}) => {
  const cleanAccountStoreName =
    account.storeName && !/platform owner|all shops|global admin/i.test(account.storeName)
      ? account.storeName
      : currentShop?.storeName || 'FRESH KIRANA Store';
  const [fullName, setFullName] = useState(account.fullName);
  const [mobile, setMobile] = useState(account.mobile);
  const [storeName, setStoreName] = useState(cleanAccountStoreName);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);
  const [pwdErr, setPwdErr] = useState<string | null>(null);

  // Special Admin Key state
  const [adminKeyPwd, setAdminKeyPwd] = useState('');
  const [currentAdminKey, setCurrentAdminKey] = useState('');
  const [newAdminKey, setNewAdminKey] = useState('');
  const [confirmAdminKey, setConfirmAdminKey] = useState('');
  const [adminKeySaving, setAdminKeySaving] = useState(false);
  const [adminKeyMsg, setAdminKeyMsg] = useState<string | null>(null);
  const [adminKeyErr, setAdminKeyErr] = useState<string | null>(null);

  // Invite & push notification state
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [showIntegrationGuide, setShowIntegrationGuide] = useState(false);

  // Partner Shop Registration & Live Availability state
  const [shopIdInput, setShopIdInput] = useState(currentShop?.shopId || activeShopId || account.shopId || 'main');
  const [shopStoreName, setShopStoreName] = useState(currentShop?.storeName || cleanAccountStoreName);
  const [shopArea, setShopArea] = useState(currentShop?.area || 'Local Neighborhood Delivery');
  const [shopOpen, setShopOpen] = useState(currentShop?.isOpen ?? true);
  const [shopAccepting, setShopAccepting] = useState(currentShop?.acceptingOrders ?? true);
  const [shopActive, setShopActive] = useState(currentShop?.isActive ?? true);
  const [shopDeliveryFee, setShopDeliveryFee] = useState(String(currentShop?.deliveryFee ?? 25));
  const [shopFreeAbove, setShopFreeAbove] = useState(String(currentShop?.freeDeliveryAbove ?? 299));
  const [shopMinOrder, setShopMinOrder] = useState(String(currentShop?.minOrderAmount ?? 99));
  const [shopAnnouncement, setShopAnnouncement] = useState(currentShop?.announcement || '');
  const [shopSaving, setShopSaving] = useState(false);
  const [shopMsg, setShopMsg] = useState<string | null>(null);
  const [shopErr, setShopErr] = useState<string | null>(null);

  useEffect(() => {
    if (!currentShop) return;
    setShopIdInput(currentShop.shopId);
    setShopStoreName(currentShop.storeName);
    setShopArea(currentShop.area || 'Local Neighborhood Delivery');
    setShopOpen(currentShop.isOpen);
    setShopAccepting(currentShop.acceptingOrders);
    setShopActive(currentShop.isActive);
    setShopDeliveryFee(String(currentShop.deliveryFee));
    setShopFreeAbove(String(currentShop.freeDeliveryAbove));
    setShopMinOrder(String(currentShop.minOrderAmount));
    setShopAnnouncement(currentShop.announcement || '');
  }, [currentShop]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileErr(null);
    setProfileSaving(true);
    try {
      const res = await authApi.updateProfile(sessionToken, {
        fullName,
        mobile,
        storeName,
      });
      onAccountUpdated(res.account);
      setProfileMsg('Owner profile updated.');
    } catch (err) {
      setProfileErr((err as ApiError).message || 'Failed to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    setPwdErr(null);
    if (newPassword !== confirmPassword) {
      setPwdErr('New passwords do not match.');
      return;
    }
    setPwdSaving(true);
    try {
      const res = await authApi.changePassword(sessionToken, {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setPwdMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwdErr((err as ApiError).message || 'Failed to change password.');
    } finally {
      setPwdSaving(false);
    }
  };

  const handleSaveAdminKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminKeyMsg(null);
    setAdminKeyErr(null);
    if (newAdminKey !== confirmAdminKey) {
      setAdminKeyErr('Special Admin Keys do not match.');
      return;
    }
    setAdminKeySaving(true);
    try {
      const res = await authApi.setAdminKey(sessionToken, {
        currentPassword: adminKeyPwd,
        currentAdminKey: currentAdminKey || undefined,
        newAdminKey,
        confirmAdminKey,
      });
      onAccountUpdated(res.account);
      setAdminKeyMsg(res.message);
      setAdminKeyPwd('');
      setCurrentAdminKey('');
      setNewAdminKey('');
      setConfirmAdminKey('');
    } catch (err) {
      setAdminKeyErr((err as ApiError).message || 'Failed to update Special Admin Key.');
    } finally {
      setAdminKeySaving(false);
    }
  };

  const handleGenerateInvite = async () => {
    try {
      const res = await authApi.createInviteCode(sessionToken);
      setInviteCode(res.inviteCode);
    } catch (err) {
      setProfileErr((err as ApiError).message || 'Could not generate invite code.');
    }
  };

  const handleEnablePush = async () => {
    const res = await registerPushNotifications();
    if (res.token) {
      setPushStatus(`Push notifications active (FCM token registered).`);
    } else if (res.permission === 'granted') {
      setPushStatus(res.error || 'Browser order notifications enabled.');
    } else {
      setPushStatus(`Notification permission: ${res.permission}`);
    }
  };

  const handleConnectGoogleFirebase = async () => {
    setProfileErr(null);
    const res = await signInWithGoogleWorkspace();
    if (!res.ok && res.error) {
      setProfileErr(res.error);
    }
  };

  const handleSavePartnerShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGlobalAdmin) return;
    setShopMsg(null);
    setShopErr(null);

    if (!firebaseUser) {
      setShopErr('Please connect your Google Firebase account first to publish your shop.');
      return;
    }

    const cleanShopId = shopIdInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleanShopId.length < 2 || cleanShopId.length > 64) {
      setShopErr('Shop ID must be 2–64 characters using lowercase letters, numbers, _ or -.');
      return;
    }
    if (!isGlobalAdmin && cleanShopId === 'main') {
      setShopErr('Partners must use their own unique Shop ID (e.g., sharma_kirana_01). Only Admin manages "main".');
      return;
    }

    const cleanStore = shopStoreName.trim().slice(0, 120);
    if (cleanStore.length < 2) {
      setShopErr('Store Display Name must be at least 2 characters.');
      return;
    }

    const deliveryFee = Number(shopDeliveryFee);
    const freeDeliveryAbove = Number(shopFreeAbove);
    const minOrderAmount = Number(shopMinOrder);
    if (
      Number.isNaN(deliveryFee) ||
      deliveryFee < 0 ||
      Number.isNaN(freeDeliveryAbove) ||
      freeDeliveryAbove < 0 ||
      Number.isNaN(minOrderAmount) ||
      minOrderAmount < 0
    ) {
      setShopErr('Delivery fee, free delivery threshold, and minimum order must be 0 or greater.');
      return;
    }

    setShopSaving(true);
    try {
      const shopRef = doc(db, 'shops', cleanShopId);
      const baseFields: Record<string, unknown> = {
        shopId: cleanShopId,
        ownerUid: currentShop?.ownerUid || firebaseUser.uid,
        storeName: cleanStore,
        area: shopArea.trim().slice(0, 160) || 'Local Neighborhood Delivery',
        isOpen: shopOpen,
        acceptingOrders: shopAccepting,
        isActive: shopActive,
        deliveryFee: Number(deliveryFee.toFixed(2)),
        freeDeliveryAbove: Number(freeDeliveryAbove.toFixed(2)),
        minOrderAmount: Number(minOrderAmount.toFixed(2)),
        autoHideOutOfStock: true,
        orderSoundEnabled: true,
        announcement: shopAnnouncement.trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      };

      if (currentShop && currentShop.shopId === cleanShopId) {
        await updateDoc(shopRef, {
          storeName: baseFields.storeName,
          area: baseFields.area,
          isOpen: baseFields.isOpen,
          acceptingOrders: baseFields.acceptingOrders,
          isActive: baseFields.isActive,
          deliveryFee: baseFields.deliveryFee,
          freeDeliveryAbove: baseFields.freeDeliveryAbove,
          minOrderAmount: baseFields.minOrderAmount,
          autoHideOutOfStock: baseFields.autoHideOutOfStock,
          orderSoundEnabled: baseFields.orderSoundEnabled,
          announcement: baseFields.announcement,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(shopRef, {
          ...baseFields,
          createdAt: serverTimestamp(),
        });
      }

      if (cleanShopId === 'main' && isGlobalAdmin) {
        await setDoc(
          doc(db, 'storeSettings', 'main'),
          {
            storeName: cleanStore,
            storeOpen: shopOpen,
            acceptingOrders: shopAccepting,
            deliveryFee: Number(deliveryFee.toFixed(2)),
            freeDeliveryAbove: Number(freeDeliveryAbove.toFixed(2)),
            minOrderAmount: Number(minOrderAmount.toFixed(2)),
            autoHideOutOfStock: true,
            orderSoundEnabled: true,
            announcement: shopAnnouncement.trim().slice(0, 300),
            updatedBy: firebaseUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }

      const profRes = await authApi.updateProfile(sessionToken, {
        fullName,
        mobile,
        storeName: cleanStore,
        shopId: cleanShopId,
      });
      onAccountUpdated(profRes.account);
      setStoreName(cleanStore);
      setShopMsg(`Shop "${cleanStore}" (${cleanShopId}) synced live to Customer Checkout.`);
    } catch (err) {
      setShopErr(err instanceof Error ? err.message : 'Unable to register/update partner shop.');
    } finally {
      setShopSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl animate-subtle-enter">
      {/* Owner Summary Card */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-4">
          <img
            src="/src/assets/images/owner_avatar_default_1795618351482.jpg"
            alt={account.fullName}
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-2xl object-cover border border-slate-200/80 ring-2 ring-emerald-50 shrink-0"
          />
          <div>
            <h2 className="text-lg font-bold text-slate-900 font-display">{account.fullName}</h2>
            <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
              <span className="font-mono text-slate-700">@{account.userId}</span>
              <span aria-hidden="true">·</span>
              <span>{account.email}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize font-semibold text-emerald-700">
                {account.role}
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {currentShop?.storeName || cleanAccountStoreName}
              <span className="ml-2 font-semibold text-emerald-700">
                · Admin Key: {account.hasAdminKey ? 'Permanent Active' : 'Not Set'}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors min-h-[42px] shrink-0"
        >
          <LogOut className="w-4 h-4" />
          Secure Logout
        </button>
      </section>

      {/* Partner Shop Registration & Live Customer Checkout Availability (Shop Owners Only) */}
      {isGlobalAdmin ? (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900 font-display">Admin Controls &amp; Monitoring</h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your Admin account monitors shops, orders, and catalogs, manages rates and stock, and can blacklist or unblacklist any Shop ID from the Admin tab. Accepting orders belongs exclusively to each Shop Owner.
          </p>
        </section>
      ) : (
      <form onSubmit={handleSavePartnerShop} className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 font-display">
                Partner Shop Registration &amp; Availability
              </h3>
              <p className="text-xs text-slate-500">
                {isGlobalAdmin
                  ? `Manage the default storefront (/shops/${shopIdInput || 'main'}). To control or blacklist any partner shop, open the Admin tab.`
                  : `Register your shop in /shops/${shopIdInput || 'shop_id'} and control Customer Checkout availability in real time.`}
              </p>
            </div>
          </div>
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap self-start sm:self-center ${
              shopOpen && shopAccepting && shopActive
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                : 'bg-amber-50 text-amber-800 border-amber-200/80'
            }`}
          >
            {shopActive ? (shopOpen && shopAccepting ? 'Live in Customer Checkout' : 'Store Paused / Closed') : 'Store Hidden'}
          </span>
        </div>

        {shopMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-900">
            {shopMsg}
          </div>
        )}
        {shopErr && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700">
            {shopErr}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Shop ID</label>
            <input
              type="text"
              required
              disabled={Boolean(currentShop) && !isGlobalAdmin}
              value={shopIdInput}
              onChange={(e) => setShopIdInput(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
              placeholder="sharma_kirana_01"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 disabled:bg-slate-50 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Shop Display Name</label>
            <input
              type="text"
              required
              value={shopStoreName}
              onChange={(e) => setShopStoreName(e.target.value)}
              placeholder="Sharma Kirana Store"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Service Area</label>
            <input
              type="text"
              value={shopArea}
              onChange={(e) => setShopArea(e.target.value)}
              placeholder="Sector 14, Main Market"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Fee (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={shopDeliveryFee}
              onChange={(e) => setShopDeliveryFee(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Free Delivery Above (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={shopFreeAbove}
              onChange={(e) => setShopFreeAbove(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Min Order Amount (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={shopMinOrder}
              onChange={(e) => setShopMinOrder(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 pt-1 text-xs font-semibold text-slate-800">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={shopActive}
              onChange={(e) => setShopActive(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-600"
            />
            Listed in Customer Storefront
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={shopOpen}
              onChange={(e) => setShopOpen(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-600"
            />
            Store Open
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={shopAccepting}
              onChange={(e) => setShopAccepting(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-600"
            />
            Accepting Customer Orders
          </label>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Store Announcement (Optional)</label>
          <input
            type="text"
            maxLength={300}
            value={shopAnnouncement}
            onChange={(e) => setShopAnnouncement(e.target.value)}
            placeholder="Delivery within 30 mins across nearby blocks"
            className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
          />
        </div>

        <button
          type="submit"
          disabled={shopSaving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[42px]"
        >
          <Save className="w-3.5 h-3.5" />
          {shopSaving ? 'Syncing Shop...' : currentShop ? 'Update Shop & Sync Checkout' : 'Register Shop & Sync Checkout'}
        </button>
      </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Details Form */}
        <form onSubmit={handleSaveProfile} className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <h3 className="text-base font-bold text-slate-900 font-display">
            Store &amp; Owner Details
          </h3>

          {profileMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-900">
              {profileMsg}
            </div>
          )}
          {profileErr && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700">
              {profileErr}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
            <input
              type="tel"
              required
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Store Name
            </label>
            <input
              type="text"
              required
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>

          <button
            type="submit"
            disabled={profileSaving}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[42px]"
          >
            {profileSaving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>

        {/* Change Password Form */}
        <form onSubmit={handleChangePassword} className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900 font-display">Change Password</h3>
          </div>

          {pwdMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-900">
              {pwdMsg}
            </div>
          )}
          {pwdErr && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700">
              {pwdErr}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
            />
          </div>

          <button
            type="submit"
            disabled={pwdSaving}
            className="rounded-xl bg-[#0D241C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-950 disabled:opacity-60 transition-colors shadow-sm min-h-[42px]"
          >
            {pwdSaving ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>

      {/* Permanent Admin Key (Khass Admin Key) Management */}
      {account.role === 'owner' && (
        <form onSubmit={handleSaveAdminKey} className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-slate-900 font-display">Permanent Admin Key (Khass Admin Key)</h3>
            </div>
            <span className={`text-xs font-semibold ${account.hasAdminKey ? 'text-emerald-700' : 'text-amber-700'}`}>
              {account.hasAdminKey ? 'Permanent · Active' : 'Not Set'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Shop Key has been retired. Your Permanent Admin Key stays saved hashed on the server for Admin Login and unlocking the Admin Control Center across all shops.
          </p>

          {adminKeyMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-900">
              {adminKeyMsg}
            </div>
          )}
          {adminKeyErr && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700">
              {adminKeyErr}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Account Password</label>
              <input
                type="password"
                required
                value={adminKeyPwd}
                onChange={(e) => setAdminKeyPwd(e.target.value)}
                placeholder="Confirm owner password"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Current Special Admin Key (if already set)
              </label>
              <input
                type="password"
                value={currentAdminKey}
                onChange={(e) => setCurrentAdminKey(e.target.value)}
                placeholder="Leave blank if setting first time"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">New Special Admin Key</label>
              <input
                type="password"
                required
                minLength={6}
                maxLength={64}
                value={newAdminKey}
                onChange={(e) => setNewAdminKey(e.target.value)}
                placeholder="Min. 6 characters"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Special Admin Key</label>
              <input
                type="password"
                required
                minLength={6}
                maxLength={64}
                value={confirmAdminKey}
                onChange={(e) => setConfirmAdminKey(e.target.value)}
                placeholder="Repeat Special Admin Key"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[42px]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={adminKeySaving}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[42px]"
          >
            {adminKeySaving ? 'Saving Key...' : account.hasAdminKey ? 'Update Special Admin Key' : 'Set Special Admin Key'}
          </button>
        </form>
      )}

      {/* Firebase, Alerts & Owner Access */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
            <Database className="w-4 h-4" />
          </div>
          <h3 className="text-base font-bold text-slate-900 font-display">Firebase Sync & Order Notifications</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5">
            <div className="font-semibold text-slate-900">Shared Firebase Project</div>
            <div className="font-mono mt-1 text-slate-700 break-all">{FIREBASE_META.projectId}</div>
            <div className="font-mono mt-0.5 text-slate-500 break-all">DB: {FIREBASE_META.firestoreDatabaseId}</div>
          </div>

          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5 flex flex-col justify-between gap-2">
            <div>
              <div className="font-semibold text-slate-900">Firebase Auth Status</div>
              <div className="mt-1">
                {firebaseUser ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Connected ({firebaseUser.email})
                  </span>
                ) : (
                  <span className="text-amber-700 font-semibold">Not connected to Firebase session</span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={handleConnectGoogleFirebase}
              className="self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              {firebaseUser ? 'Switch Firebase Account' : 'Connect Firebase with Google'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={handleEnablePush}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors shadow-sm min-h-[42px]"
          >
            <Bell className="w-4 h-4" />
            Enable Push Notifications
          </button>
          <button
            type="button"
            onClick={playOrderAlertChime}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[42px]"
          >
            <Volume2 className="w-4 h-4 text-emerald-600" />
            Test Order Sound
          </button>
          {account.role === 'owner' && (
            <button
              type="button"
              onClick={handleGenerateInvite}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[42px]"
            >
              <KeyRound className="w-4 h-4 text-emerald-600" />
              Generate Co-Owner Invite Code
            </button>
          )}
        </div>

        {pushStatus && (
          <div className="text-xs text-slate-700 bg-slate-50 rounded-xl px-3.5 py-2.5">{pushStatus}</div>
        )}

        {inviteCode && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex items-center justify-between gap-3">
            <div className="text-xs text-emerald-900">
              Single-use 24h Invite Code: <strong className="font-mono text-sm">{inviteCode}</strong>
            </div>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(inviteCode)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
          </div>
        )}
      </section>

      {/* Customer App Sync & Android APK Instructions */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <button
          type="button"
          onClick={() => setShowIntegrationGuide((prev) => !prev)}
          className="w-full flex items-center justify-between text-left"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-700 shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <span className="text-base font-bold text-slate-900 font-display">
              Customer App Sync, Firebase Config & Android APK Guide
            </span>
          </div>
          <span className="text-xs font-semibold text-emerald-700">
            {showIntegrationGuide ? 'Hide' : 'View Setup'}
          </span>
        </button>

        {showIntegrationGuide && (
          <div className="mt-4 pt-4 border-t border-slate-100 space-y-4 text-xs text-slate-700 leading-relaxed">
            <div>
              <h4 className="font-bold text-slate-900 flex items-center gap-1.5 mb-1">
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                1. Shared Firestore Schema (Customer App → Admin App)
              </h4>
              <p>
                Connect your Customer Grocery App to Firebase project <code className="font-mono">{FIREBASE_META.projectId}</code> and database{' '}
                <code className="font-mono">{FIREBASE_META.firestoreDatabaseId}</code>. Write new orders to the shared{' '}
                <code className="font-mono">orders</code> collection with <code className="font-mono">status: &quot;new&quot;</code>,{' '}
                <code className="font-mono">customerId</code>, <code className="font-mono">customerName</code>,{' '}
                <code className="font-mono">customerPhone</code>, <code className="font-mono">deliveryAddress</code>,{' '}
                <code className="font-mono">totalAmount</code>, <code className="font-mono">paymentMethod</code>,{' '}
                <code className="font-mono">itemCount</code>, <code className="font-mono">items</code>, and server timestamps.
              </p>
            </div>

            <div>
              <h4 className="font-bold text-slate-900 mb-1">2. Android APK Build (Capacitor)</h4>
              <pre className="bg-[#0D241C] text-emerald-50 rounded-xl p-3.5 overflow-x-auto font-mono text-[11px]">
{`npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Grocery Partner" com.grocerypartner.admin --web-dir dist
npx cap add android
npx cap sync android
npx cap open android`}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
