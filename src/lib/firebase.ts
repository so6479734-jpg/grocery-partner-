import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  Timestamp,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getMessaging, getToken, onMessage, isSupported } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

export const FIREBASE_META = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(error: unknown, fallback: string): string {
  const rawMsg = error instanceof Error ? error.message : String(error || '');
  let innerError = rawMsg;
  let path = '';
  if (rawMsg.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: string; path?: string | null };
      if (typeof parsed.error === 'string' && parsed.error) innerError = parsed.error;
      if (typeof parsed.path === 'string' && parsed.path) path = parsed.path;
    } catch {
      // keep rawMsg
    }
  }
  const lower = innerError.toLowerCase();
  if (lower.includes('permission_denied') || lower.includes('missing or insufficient permissions')) {
    return `Permission denied${path ? ` on ${path}` : ''}. Verify your Google account has Admin/Partner access and that the product's category exists in Firestore.`;
  }
  return innerError || fallback;
}

export async function testConnection(): Promise<{ connected: boolean; error?: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { connected: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { connected: false, error: msg };
    }
    // Permission error or missing test doc still confirms Firestore endpoint responded
    return { connected: true };
  }
}

export function toDateSafe(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === 'number' || typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export async function signInWithGoogleWorkspace(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}> {
  try {
    await signInWithPopup(auth, googleProvider);
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: string }).code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { ok: false, cancelled: true };
    }
    if (code === 'auth/popup-blocked') {
      return {
        ok: false,
        error: 'Sign-in popup was blocked by the browser. Please allow popups for this site and try again.',
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to connect Google Firebase account.',
    };
  }
}

export async function trySyncFirebaseEmailAuth(email: string, password: string): Promise<{ ok: boolean; reason?: string }> {
  try {
    await signInWithEmailAndPassword(auth, email, password);
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: string }).code || '';
    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
      try {
        await createUserWithEmailAndPassword(auth, email, password);
        return { ok: true };
      } catch (createErr) {
        return { ok: false, reason: (createErr as { code?: string }).code || 'auth_failed' };
      }
    }
    return { ok: false, reason: code || 'auth_failed' };
  }
}

export async function signOutFirebase() {
  await firebaseSignOut(auth);
}

export async function registerPushNotifications(
  onForegroundMessage?: (payload: { title: string; body: string; orderId?: string }) => void
): Promise<{ supported: boolean; permission: NotificationPermission | 'unsupported'; token?: string; error?: string }> {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return { supported: false, permission: 'unsupported' };
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { supported: true, permission };
    }

    const fcmSupported = await isSupported();
    if (!fcmSupported) {
      return { supported: true, permission, error: 'FCM Web Push is unavailable in this browser context; local browser alerts are active.' };
    }

    let swReg: ServiceWorkerRegistration | undefined;
    if ('serviceWorker' in navigator) {
      swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    }

    const messaging = getMessaging(app);
    if (onForegroundMessage) {
      onMessage(messaging, (payload) => {
        onForegroundMessage({
          title: payload.notification?.title || 'New Customer Order',
          body: payload.notification?.body || 'Check Orders tab for incoming details.',
          orderId: payload.data?.orderId,
        });
      });
    }

    const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
    if (!vapidKey) {
      return {
        supported: true,
        permission,
        error: 'Browser notification permission granted. Add VITE_FIREBASE_VAPID_KEY to enable background FCM device tokens.',
      };
    }

    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
    return { supported: true, permission, token };
  } catch (err) {
    return {
      supported: true,
      permission: typeof Notification !== 'undefined' ? Notification.permission : 'default',
      error: err instanceof Error ? err.message : 'Unable to initialize push notifications.',
    };
  }
}
