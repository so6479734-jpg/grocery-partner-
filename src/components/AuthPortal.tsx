import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { authApi, type ApiError } from '../lib/api';
import { trySyncFirebaseEmailAuth } from '../lib/firebase';
import type { AdminAccount } from '../types';

interface AuthPortalProps {
  initialMode?: 'login' | 'admin_login';
  onOpenCustomerStore?: () => void;
  onAuthenticated: (
    token: string,
    account: AdminAccount,
    options?: { openAdminTab?: boolean; adminVerified?: boolean }
  ) => void;
}

type AuthMode = 'login' | 'admin_login' | 'admin_create' | 'register' | 'otp' | 'forgot' | 'forgot_verify';

function getInitialAuthMode(propMode?: 'login' | 'admin_login'): AuthMode {
  if (propMode) return propMode;
  if (typeof window !== 'undefined') {
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    if (path.includes('admin') || hash.includes('admin') || search.includes('mode=admin')) {
      return 'admin_login';
    }
  }
  return 'login';
}

export const AuthPortal: React.FC<AuthPortalProps> = ({
  initialMode,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>(() => getInitialAuthMode(initialMode));
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(true);
  const [hasOwner, setHasOwner] = useState<boolean>(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Admin Login (Special Admin Key) fields
  const [adminIdentifier, setAdminIdentifier] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [specialAdminKey, setSpecialAdminKey] = useState('');
  const [showSpecialAdminKey, setShowSpecialAdminKey] = useState(false);

  // Register / Create Admin fields
  const [fullName, setFullName] = useState('');
  const [userId, setUserId] = useState('');
  const [userIdEdited, setUserIdEdited] = useState(false);
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [storeName, setStoreName] = useState('FRESH KIRANA Store');
  const [shopKey, setShopKey] = useState('');
  const [showShopKey, setShowShopKey] = useState(false);
  const [regAdminKey, setRegAdminKey] = useState('');
  const [hasEnvAdminKey, setHasEnvAdminKey] = useState(false);
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  // OTP & Reset fields
  const [challengeId, setChallengeId] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [expirySeconds, setExpirySeconds] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [pendingCredsForFirebase, setPendingCredsForFirebase] = useState<{ emailOrId: string; password: string } | null>(null);

  useEffect(() => {
    authApi
      .health()
      .then((res) => {
        setSmtpConfigured(res.smtpConfigured);
        setHasOwner(res.hasOwner);
        setHasEnvAdminKey(Boolean(res.hasEnvAdminKey));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (expirySeconds <= 0 && cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setExpirySeconds((prev) => (prev > 0 ? prev - 1 : 0));
      setCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expirySeconds, cooldownSeconds]);

  const formatClock = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await authApi.login({ identifier: identifier.trim(), password });
      setChallengeId(res.challengeId);
      setMaskedEmail(res.maskedEmail);
      setExpirySeconds(res.expiresInSeconds);
      setCooldownSeconds(res.resendCooldownSeconds);
      setOtp('');
      setPendingCredsForFirebase({ emailOrId: identifier.trim(), password });
      setMode('otp');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await authApi.adminLogin({
        identifier: adminIdentifier.trim(),
        password: adminPassword,
        adminKey: specialAdminKey,
      });
      if (res.account.email) {
        await trySyncFirebaseEmailAuth(res.account.email, adminPassword).catch(() => {});
      }
      onAuthenticated(res.token, res.account, {
        openAdminTab: true,
        adminVerified: res.adminVerified,
      });
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Admin authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authApi.verifyOtp({ challengeId, otp: otp.trim() });
      if (pendingCredsForFirebase && res.account.email) {
        await trySyncFirebaseEmailAuth(res.account.email, pendingCredsForFirebase.password);
      }
      onAuthenticated(res.token, res.account);
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldownSeconds > 0 || !challengeId) return;
    setError(null);
    setLoading(true);
    try {
      const res = await authApi.resendOtp({ challengeId });
      setMaskedEmail(res.maskedEmail);
      setExpirySeconds(res.expiresInSeconds);
      setCooldownSeconds(res.resendCooldownSeconds);
      setNotice(`A new 6-digit verification code was sent to ${res.maskedEmail}.`);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.retryAfterSeconds) {
        setCooldownSeconds(apiErr.retryAfterSeconds);
      }
      setError(apiErr.message || 'Unable to resend OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (regPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    const effectiveUserId =
      userId.trim() ||
      email
        .split('@')[0]
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
    setLoading(true);
    try {
      const isPlatformCreate = mode === 'admin_create';
      const res = await authApi.register({
        fullName,
        userId: effectiveUserId,
        email,
        mobile,
        storeName: storeName.trim() || 'FRESH KIRANA Store',
        isPlatformAdmin: isPlatformCreate,
        shopKey: isPlatformCreate ? undefined : shopKey.trim() || undefined,
        adminKey: !hasEnvAdminKey && regAdminKey.trim() ? regAdminKey.trim() : undefined,
        password: regPassword,
        confirmPassword,
        inviteCode: inviteCode || undefined,
      });

      const keyForImmediateLogin = regAdminKey.trim();
      if (mode === 'admin_create' && keyForImmediateLogin) {
        try {
          const loginRes = await authApi.adminLogin({
            identifier: email.trim(),
            password: regPassword,
            adminKey: keyForImmediateLogin,
          });
          if (loginRes.account.email) {
            await trySyncFirebaseEmailAuth(loginRes.account.email, regPassword).catch(() => {});
          }
          setHasOwner(true);
          onAuthenticated(loginRes.token, loginRes.account, {
            openAdminTab: true,
            adminVerified: loginRes.adminVerified,
          });
          return;
        } catch (loginErr) {
          const apiLoginErr = loginErr as ApiError;
          setNotice(
            `Admin account created for ${res.account.email}. Enter your Special Admin Key below to sign in (${apiLoginErr.message}).`
          );
          setAdminIdentifier(email.trim());
          setAdminPassword('');
          setSpecialAdminKey('');
          setHasOwner(true);
          setMode('admin_login');
          return;
        }
      }

      setNotice(res.message);
      setIdentifier(email);
      setAdminIdentifier(email);
      setPassword('');
      setAdminPassword('');
      setHasOwner(true);
      setMode(mode === 'admin_create' || regAdminKey.trim() ? 'admin_login' : 'login');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await authApi.forgotPassword({ identifier: identifier.trim() });
      setChallengeId(res.challengeId);
      setMaskedEmail(res.maskedEmail);
      setExpirySeconds(res.expiresInSeconds);
      setCooldownSeconds(res.resendCooldownSeconds);
      setOtp('');
      setMode('forgot_verify');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Unable to initiate password reset.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (resetNewPassword !== resetConfirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.resetPassword({
        challengeId,
        otp: otp.trim(),
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword,
      });
      setNotice(res.message);
      setResetNewPassword('');
      setResetConfirmPassword('');
      setOtp('');
      setMode('login');
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F9F8] lg:grid lg:grid-cols-12">
      {/* Left Brand Showcase (Desktop) */}
      <div className="hidden lg:flex lg:col-span-5 relative overflow-hidden bg-[#0D241C] items-stretch">
        <img
          src="/src/assets/images/category_pantry_staples_1795618351587.jpg"
          alt="Kirana store staples and provisions in Grocery Partner"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-40 scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#081913]/95 via-[#0D241C]/75 to-[#0D241C]/50" />
        <div className="relative z-10 flex flex-col justify-between p-10 text-white w-full">
          <div className="flex items-center gap-3">
            <img
              src="/src/assets/images/grocery_partner_icon_1795618351135.jpg"
              alt="Grocery Partner"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover bg-white ring-1 ring-white/25"
            />
            <div>
              <span className="block text-lg font-bold tracking-tight font-display">Grocery Partner</span>
              <span className="block text-[11px] text-emerald-200/80">FRESH KIRANA Operations</span>
            </div>
          </div>

          <div className="max-w-md">
            <h1 className="text-3xl font-bold leading-tight text-balance font-display">
              Grocery Partner &amp; Store Command Center
            </h1>
            <p className="mt-3 text-sm text-emerald-50/85 leading-relaxed">
              Manage all registered Kirana shops, control live market rates and stock, oversee real-time orders, and blacklist any non-compliant shop ID.
            </p>
            <div className="mt-8 space-y-3 text-sm text-emerald-50/90">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Real-time Firestore order sync & instant alerts</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Two-step password + 6-digit email OTP verification</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Android PWA installable & Capacitor APK ready</span>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/10 text-xs text-emerald-200/80">
            Authorized Shop Owners Only
          </div>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="lg:col-span-7 flex flex-col min-h-screen bg-white lg:rounded-l-3xl lg:shadow-[-8px_0_30px_rgba(13,36,28,0.06)]">
        {/* Top Bar with Mobile Brand & Top-Right Admin Login Option */}
        <div className="w-full flex items-center justify-between gap-4 px-5 pt-4 sm:px-8 sm:pt-5">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <img
              src="/src/assets/images/grocery_partner_icon_1795618351135.jpg"
              alt="Grocery Partner"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-xl object-cover border border-slate-200 shrink-0"
            />
            <span className="text-base font-bold text-slate-900 truncate font-display">Grocery Partner</span>
          </div>
          <div className="hidden lg:block" aria-hidden="true" />

          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all min-h-[40px] whitespace-nowrap shrink-0 ${
                mode === 'login' || mode === 'register' || mode === 'otp'
                  ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
              aria-label="Open Store Owner Sign In"
            >
              <User className={`w-3.5 h-3.5 shrink-0 ${mode === 'login' || mode === 'register' || mode === 'otp' ? 'text-white' : 'text-emerald-600'}`} />
              <span>Store Owner Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('admin_login');
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all min-h-[40px] whitespace-nowrap shrink-0 ${
                mode === 'admin_login' || mode === 'admin_create'
                  ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
              aria-label="Open Admin Login"
            >
              <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${mode === 'admin_login' || mode === 'admin_create' ? 'text-white' : 'text-emerald-600'}`} />
              <span>Admin Login</span>
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col justify-center px-5 py-6 sm:px-10 lg:px-16">
          <div className="w-full max-w-md mx-auto animate-subtle-enter">
            {/* Mode Tabs for Store Owner Sign In / Admin Login / Register */}
            {(mode === 'login' || mode === 'register' || mode === 'admin_login') && (
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100/90 border border-slate-200/70 rounded-xl mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`py-2.5 px-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-all min-h-[44px] whitespace-nowrap ${
                    mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Store Owner Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('admin_login');
                    setError(null);
                  }}
                  className={`py-2.5 px-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-all min-h-[44px] whitespace-nowrap ${
                    mode === 'admin_login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`py-2.5 px-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-all min-h-[44px] whitespace-nowrap ${
                    mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register
                </button>
              </div>
            )}

            {!hasOwner && (mode === 'login' || mode === 'admin_login') && (
              <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-900 leading-relaxed flex flex-col gap-2">
                <div>
                  <strong>First-Time Setup Required:</strong> No Store Owner / Admin account is registered on this server yet. Create your Admin Login account once before signing in.
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const typed = (mode === 'admin_login' ? adminIdentifier : identifier).trim();
                      if (typed.includes('@') && !email) {
                        setEmail(typed);
                        if (!userIdEdited) {
                          setUserId(typed.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40));
                        }
                      } else if (typed && !typed.includes('@') && !userId) {
                        setUserId(typed);
                        setUserIdEdited(true);
                      }
                      setError(null);
                      setNotice(null);
                      setMode(mode === 'admin_login' ? 'admin_create' : 'register');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 transition-colors"
                  >
                    Create Admin Login
                  </button>
                </div>
              </div>
            )}

            {!smtpConfigured && mode === 'login' && (
              <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 leading-relaxed">
                <strong>SMTP Required for Email OTP:</strong> Add <code className="font-mono">SMTP_HOST</code>,{' '}
                <code className="font-mono">SMTP_USER</code>, and <code className="font-mono">SMTP_PASS</code> in{' '}
                <strong>Settings → Secrets</strong>, or use <strong>Admin Login</strong> in the top-right corner with your Special Admin Key.
              </div>
            )}

          {error && (
            <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {notice && (
            <div role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              {notice}
            </div>
          )}

          {/* LOGIN STEP 1 */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Sign in to your store</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Enter your User ID or Email ID and Password to receive a 6-digit Email OTP.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="login-identifier">
                  User ID or Email ID
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-identifier"
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="owner_id or owner@store.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="login-password">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Verifying & Sending OTP...' : 'Continue & Send Email OTP'}
              </button>
            </form>
          )}

          {/* DEDICATED ADMIN LOGIN PAGE (WITH SPECIAL ADMIN KEY) */}
          {mode === 'admin_login' && (
            <form onSubmit={handleAdminLoginSubmit} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Store Owner Sign In
              </button>
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 mb-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  Authorized Admin Access
                </div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Admin Login</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Enter your Admin Email/User ID, Password, and Special Admin Key to manage rates, stock, and shop ID blacklists.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="admin-login-identifier">
                  Admin Email ID or User ID
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-login-identifier"
                    type="text"
                    required
                    value={adminIdentifier}
                    onChange={(e) => setAdminIdentifier(e.target.value)}
                    placeholder="so6479734@gmail.com or admin_id"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="admin-login-password">
                    Admin Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (adminIdentifier.trim()) setIdentifier(adminIdentifier.trim());
                      setMode('forgot');
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-login-password"
                    type={showAdminPassword ? 'text' : 'password'}
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter your admin password"
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                    aria-label={showAdminPassword ? 'Hide admin password' : 'Show admin password'}
                  >
                    {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="admin-special-key">
                  Special Admin Key (Khass Admin Key)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-special-key"
                    type={showSpecialAdminKey ? 'text' : 'password'}
                    required
                    value={specialAdminKey}
                    onChange={(e) => setSpecialAdminKey(e.target.value)}
                    placeholder="Enter your Special Admin Key"
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50/30 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSpecialAdminKey((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                    aria-label={showSpecialAdminKey ? 'Hide Special Admin Key' : 'Show Special Admin Key'}
                  >
                    {showSpecialAdminKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Verified securely on the server. Customers cannot access Admin Controls.
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Verifying Admin Key...' : 'Sign In to Admin Control Center'}
              </button>

              {!hasOwner && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode('admin_create');
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    New setup? Create Admin Login Account
                  </button>
                </div>
              )}
            </form>
          )}

          {/* CREATE ADMIN LOGIN (FIRST-TIME ADMIN SETUP) */}
          {mode === 'admin_create' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <button
                type="button"
                onClick={() => {
                  setMode('admin_login');
                  setError(null);
                  setNotice(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Admin Login
              </button>

              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 mb-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  First-Time Admin Setup
                </div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Create Admin Login</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Create your primary Admin Login account with your Special Admin Key.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-name">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-create-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Store Owner"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-userid">
                    Admin User ID
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-create-userid"
                      type="text"
                      required
                      value={userId}
                      onChange={(e) => {
                        setUserIdEdited(true);
                        setUserId(e.target.value);
                      }}
                      placeholder="freshkirana_admin"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-email">
                    Admin Email ID
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-create-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEmail(val);
                        if (!userIdEdited && val.includes('@')) {
                          setUserId(val.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40));
                        }
                      }}
                      placeholder="so6479734@gmail.com"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-mobile">
                    Mobile Number
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-create-mobile"
                      type="tel"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
                <strong>Authority Scope:</strong> Store Admin (Rates, Stock &amp; Shop Blacklist)
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-pass">
                    Admin Password
                  </label>
                  <input
                    id="admin-create-pass"
                    type="password"
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-confirm">
                    Confirm Password
                  </label>
                  <input
                    id="admin-create-confirm"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-key">
                  {hasEnvAdminKey
                    ? 'Permanent Admin Key (Enter ADMIN_MASTER_KEY to sign in immediately)'
                    : 'Permanent Admin Key (Khass Admin Key · Min. 6 chars)'}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-create-key"
                    type="password"
                    required={!hasEnvAdminKey}
                    minLength={hasEnvAdminKey ? undefined : 6}
                    maxLength={64}
                    value={regAdminKey}
                    onChange={(e) => setRegAdminKey(e.target.value)}
                    placeholder={hasEnvAdminKey ? 'Optional: enter ADMIN_MASTER_KEY' : 'Create permanent Admin Key'}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50/30 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Saved permanently (hashed on server) for all future Admin Login &amp; Admin Control access.
                </p>
              </div>

              {hasOwner && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="admin-create-invite">
                    Owner Invite Code
                  </label>
                  <input
                    id="admin-create-invite"
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="GP-XXXXXXXX"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Creating Admin Login...' : 'Create Admin Account & Continue'}
              </button>
            </form>
          )}

          {/* LOGIN STEP 2: 6-DIGIT EMAIL OTP */}
          {mode === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>

              <div>
                <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-3">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Verify 6-digit Email OTP</h2>
                <p className="mt-1 text-sm text-slate-500">
                  We sent a verification code to <span className="font-semibold text-slate-800">{maskedEmail}</span>.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700" htmlFor="otp-code">
                    6-Digit OTP Code
                  </label>
                  <span className={`text-xs font-mono tabular-nums ${expirySeconds <= 60 ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                    Expires in {formatClock(expirySeconds)}
                  </span>
                </div>
                <input
                  id="otp-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full text-center tracking-[0.5em] font-mono text-2xl font-bold py-3 rounded-xl border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6 || expirySeconds === 0}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Verifying OTP...' : 'Verify & Open Dashboard'}
              </button>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <span className="text-slate-500">Did not receive the code?</span>
                <button
                  type="button"
                  disabled={cooldownSeconds > 0 || loading}
                  onClick={handleResendOtp}
                  className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:text-emerald-800 disabled:text-slate-400"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {cooldownSeconds > 0 ? `Resend in ${cooldownSeconds}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          {/* REGISTRATION */}
          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Register Shop Owner</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {hasOwner
                    ? 'An authorized Owner Invite Code is required to add another admin.'
                    : 'Claim the primary Store Owner account for Grocery Partner.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Patel"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unique User ID</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={userId}
                      onChange={(e) => setUserId(e.target.value)}
                      placeholder="greenmarket_01"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email ID</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@grocery.com"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="+1 555 234 5678"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Store Name</label>
                  <div className="relative">
                    <Store className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      placeholder="FRESH KIRANA Store"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="register-shop-key">
                    Shop Key (Optional)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="register-shop-key"
                      type={showShopKey ? 'text' : 'password'}
                      minLength={6}
                      maxLength={64}
                      value={shopKey}
                      onChange={(e) => setShopKey(e.target.value)}
                      placeholder="Enter Shop Key (min. 6 chars)"
                      className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowShopKey((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                      aria-label={showShopKey ? 'Hide Shop Key' : 'Show Shop Key'}
                    >
                      {showShopKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              </div>

              {!hasEnvAdminKey && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="register-admin-key">
                    Permanent Admin Key (Khass Admin Key · Min. 6 chars)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="register-admin-key"
                      type="password"
                      required={!hasOwner}
                      minLength={6}
                      maxLength={64}
                      value={regAdminKey}
                      onChange={(e) => setRegAdminKey(e.target.value)}
                      placeholder="Set permanent key for Admin Login"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                    />
                  </div>
                </div>
              )}

              {hasOwner && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Owner Invite Code</label>
                  <input
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="GP-XXXXXXXX"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Creating Owner Account...' : 'Create Authorized Account'}
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD STEP 1 */}
          {mode === 'forgot' && (
            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
              <div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Reset owner password</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Enter your User ID or registered Email ID to receive a 6-digit reset OTP.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">User ID or Email ID</label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="owner@store.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Sending Reset OTP...' : 'Send Reset OTP'}
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD STEP 2 */}
          {mode === 'forgot_verify' && (
            <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Change Account
              </button>
              <div>
                <h2 className="text-2xl font-bold text-slate-900 font-display">Enter OTP & new password</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Code sent to <span className="font-semibold text-slate-800">{maskedEmail}</span> · Expires in{' '}
                  <span className="font-mono">{formatClock(expirySeconds)}</span>
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">6-Digit OTP</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full text-center tracking-[0.4em] font-mono text-xl font-bold py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetConfirmPassword}
                  onChange={(e) => setResetConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 min-h-[44px]"
                />
              </div>
              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors shadow-sm min-h-[46px]"
              >
                {loading ? 'Updating Password...' : 'Reset Password'}
              </button>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={cooldownSeconds > 0 || loading}
                  onClick={handleResendOtp}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 disabled:text-slate-400"
                >
                  {cooldownSeconds > 0 ? `Resend OTP in ${cooldownSeconds}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
