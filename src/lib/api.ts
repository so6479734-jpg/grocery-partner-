import type { AdminAccount } from '../types';

export interface ApiError extends Error {
  status?: number;
  code?: string;
  retryAfterSeconds?: number;
}

async function request<T>(url: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (!res.ok) {
    const err = new Error(typeof data.error === 'string' ? data.error : 'Request failed') as ApiError;
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    err.retryAfterSeconds = typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : undefined;
    throw err;
  }

  return data as T;
}

export const authApi = {
  health: () =>
    request<{
      ok: boolean;
      smtpConfigured: boolean;
      hasOwner: boolean;
      hasEnvAdminKey?: boolean;
    }>('/api/health'),

  register: (payload: {
    fullName: string;
    userId: string;
    email: string;
    mobile: string;
    storeName?: string;
    isPlatformAdmin?: boolean;
    shopId?: string;
    shopKey?: string;
    adminKey?: string;
    password: string;
    confirmPassword: string;
    inviteCode?: string;
  }) =>
    request<{ message: string; account: AdminAccount }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminLogin: (payload: { identifier: string; password: string; adminKey: string }) =>
    request<{
      token: string;
      expiresAt: number;
      adminVerified: boolean;
      account: AdminAccount;
    }>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyAdminKey: (token: string, adminKey: string) =>
    request<{ adminVerified: boolean }>(
      '/api/auth/verify-admin-key',
      {
        method: 'POST',
        body: JSON.stringify({ adminKey }),
      },
      token
    ),

  lockAdmin: (token: string) =>
    request<{ adminVerified: boolean }>(
      '/api/auth/lock-admin',
      { method: 'POST' },
      token
    ),

  setAdminKey: (
    token: string,
    payload: {
      currentPassword: string;
      currentAdminKey?: string;
      newAdminKey: string;
      confirmAdminKey: string;
    }
  ) =>
    request<{ message: string; account: AdminAccount }>(
      '/api/auth/set-admin-key',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  login: (payload: { identifier: string; password: string }) =>
    request<{
      challengeId: string;
      maskedEmail: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyOtp: (payload: { challengeId: string; otp: string }) =>
    request<{ token: string; expiresAt: number; account: AdminAccount }>('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resendOtp: (payload: { challengeId: string }) =>
    request<{
      challengeId: string;
      maskedEmail: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>('/api/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  forgotPassword: (payload: { identifier: string }) =>
    request<{
      challengeId: string;
      maskedEmail: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetPassword: (payload: {
    challengeId: string;
    otp: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    request<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProfile: (
    token: string,
    payload: { fullName: string; mobile: string; storeName: string; shopId?: string }
  ) =>
    request<{ account: AdminAccount }>(
      '/api/auth/profile',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      token
    ),

  changePassword: (
    token: string,
    payload: { currentPassword: string; newPassword: string; confirmPassword: string }
  ) =>
    request<{ message: string }>(
      '/api/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  createInviteCode: (token: string) =>
    request<{ inviteCode: string; expiresAt: number }>(
      '/api/auth/invite-code',
      { method: 'POST' },
      token
    ),

  logout: (token: string) =>
    request<{ message: string }>('/api/auth/logout', { method: 'POST' }, token),
};
