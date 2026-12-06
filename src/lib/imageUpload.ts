import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from './firebase';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB storage space per photo
export const MAX_RAW_INPUT_BYTES = 25 * 1024 * 1024; // Allow up to 25 MB camera files and auto-fit to 5 MB / 5 MP
const MAX_DIMENSION_PX = 2592; // ~5 MP (2592x1944) crisp product resolution

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to read image file. Please choose a valid JPG, PNG, or WebP photo.'));
    };
    img.src = objectUrl;
  });
}

async function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image optimization failed.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

/**
 * Prepares any selected photo (including high-res 5 MP+ mobile camera photos)
 * so the resulting image fits cleanly inside the 5 MB upload space.
 */
export async function prepareImageForFiveMbSpace(file: File): Promise<{
  blob: Blob;
  mimeType: string;
  ext: string;
  optimized: boolean;
}> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select an image file (JPG, PNG, WebP).');
  }
  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error('Selected photo exceeds 25 MB raw limit. Please choose a smaller photo.');
  }

  const supportedDirectTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  if (file.size <= MAX_UPLOAD_BYTES && supportedDirectTypes.has(file.type)) {
    const ext =
      file.type === 'image/png'
        ? 'png'
        : file.type === 'image/webp'
          ? 'webp'
          : file.type === 'image/gif'
            ? 'gif'
            : 'jpg';
    return { blob: file, mimeType: file.type, ext, optimized: false };
  }

  const img = await loadImageElement(file);
  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  let targetW = Math.max(1, Math.round((img.naturalWidth || 1200) * scale));
  let targetH = Math.max(1, Math.round((img.naturalHeight || 1200) * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas unavailable for image optimization.');
  }

  const qualities = [0.9, 0.82, 0.72, 0.6];
  for (let pass = 0; pass < 3; pass++) {
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const q of qualities) {
      const candidate = await canvasToBlob(canvas, 'image/jpeg', q);
      if (candidate.size <= MAX_UPLOAD_BYTES) {
        return { blob: candidate, mimeType: 'image/jpeg', ext: 'jpg', optimized: true };
      }
    }
    targetW = Math.max(640, Math.round(targetW * 0.78));
    targetH = Math.max(640, Math.round(targetH * 0.78));
  }

  throw new Error('Unable to fit this image within 5 MB upload space. Please try another photo.');
}

async function tryFirebaseStorageUpload(
  blob: Blob,
  folder: 'products' | 'categories',
  safeBaseName: string,
  mimeType: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const storageRef = ref(storage, `${folder}/${Date.now()}_${safeBaseName}`);
    const task = uploadBytesResumable(storageRef, blob, { contentType: mimeType });
    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        task.cancel();
        reject(new Error('Firebase Storage upload timed out.'));
      }
    }, 8000);

    task.on(
      'state_changed',
      (snap) => {
        if (!settled && snap.totalBytes > 0) {
          onProgress?.(Math.min(90, Math.round((snap.bytesTransferred / snap.totalBytes) * 90)));
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(err);
        }
      },
      async () => {
        if (settled) return;
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          settled = true;
          window.clearTimeout(timeoutId);
          onProgress?.(100);
          resolve(url);
        } catch (err) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(err);
        }
      }
    );
  });
}

async function uploadToPartnerServer(
  blob: Blob,
  mimeType: string,
  sessionToken: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  onProgress?.(45);
  const res = await fetch('/api/uploads/image', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'Content-Type': mimeType,
    },
    body: blob,
  });

  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Server photo upload failed.');
  }

  onProgress?.(100);
  return `${window.location.origin}${data.url}`;
}

/**
 * Uploads a product/category photo up to 5 MB (auto-optimizing 5 MP+ camera files).
 * Tries Firebase Storage first and falls back automatically to the authenticated
 * Partner server 5 MB image space if Firebase Storage is unavailable.
 */
export async function uploadProductPhoto(
  file: File,
  folder: 'products' | 'categories',
  sessionToken: string | null,
  onProgress?: (pct: number) => void
): Promise<{ url: string; sizeBytes: number; optimized: boolean }> {
  onProgress?.(10);
  const prepared = await prepareImageForFiveMbSpace(file);
  const safeBaseName = `${file.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[^.]+$/, '') || 'photo'}.${prepared.ext}`;

  try {
    const firebaseUrl = await tryFirebaseStorageUpload(
      prepared.blob,
      folder,
      safeBaseName,
      prepared.mimeType,
      onProgress
    );
    return { url: firebaseUrl, sizeBytes: prepared.blob.size, optimized: prepared.optimized };
  } catch (firebaseErr) {
    if (!sessionToken) {
      throw firebaseErr instanceof Error ? firebaseErr : new Error('Photo upload failed.');
    }
    const serverUrl = await uploadToPartnerServer(prepared.blob, prepared.mimeType, sessionToken, onProgress);
    return { url: serverUrl, sizeBytes: prepared.blob.size, optimized: prepared.optimized };
  }
}
