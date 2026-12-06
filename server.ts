import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import nodemailer from 'nodemailer';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral in-memory fallback secret if SESSION_SECRET / OTP_SECRET is unset
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const OTP_SECRET = process.env.OTP_SECRET || process.env.SESSION_SECRET || EPHEMERAL_SECRET;

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_OTP_ATTEMPTS = 5;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// --- Persistent SQLite Auth Store ---
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const uploadsDir = path.join(dataDir, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
const db = new DatabaseSync(path.join(dataDir, 'grocery_partner.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS admin_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    mobile TEXT NOT NULL,
    store_name TEXT NOT NULL DEFAULT 'FreshKirana Store',
    aa_shopkey TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner',
    is_authorized INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  UPDATE admin_accounts
  SET store_name = 'FreshKirana Store'
  WHERE store_name = 'Grocery Partner Store';

  CREATE TABLE IF NOT EXISTS otp_challenges (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    purpose TEXT NOT NULL,
    otp_hmac TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (account_id) REFERENCES admin_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (account_id) REFERENCES admin_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS owner_invites (
    code_hash TEXT PRIMARY KEY,
    created_by INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (created_by) REFERENCES admin_accounts(id) ON DELETE CASCADE
  );
`);

// Safe migration for existing SQLite databases created prior to admin_key_hash / shop_id / admin_verified
const adminCols = db.prepare('PRAGMA table_info(admin_accounts)').all() as { name: string }[];
if (!adminCols.some((c) => c.name === 'aa_shopkey')) {
  db.exec("ALTER TABLE admin_accounts ADD COLUMN aa_shopkey TEXT NOT NULL DEFAULT '';");
}
if (!adminCols.some((c) => c.name === 'admin_key_hash')) {
  db.exec("ALTER TABLE admin_accounts ADD COLUMN admin_key_hash TEXT NOT NULL DEFAULT '';");
}
if (!adminCols.some((c) => c.name === 'shop_id')) {
  db.exec("ALTER TABLE admin_accounts ADD COLUMN shop_id TEXT NOT NULL DEFAULT 'main';");
}
if (!adminCols.some((c) => c.name === 'shop_key_hash')) {
  db.exec("ALTER TABLE admin_accounts ADD COLUMN shop_key_hash TEXT NOT NULL DEFAULT '';");
}
const sessionCols = db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
if (!sessionCols.some((c) => c.name === 'admin_verified')) {
  db.exec('ALTER TABLE sessions ADD COLUMN admin_verified INTEGER NOT NULL DEFAULT 0;');
}

interface AdminAccountRow {
  id: number;
  user_id: string;
  full_name: string;
  email: string;
  mobile: string;
  store_name: string;
  shop_id: string;
  aa_shopkey: string;
  admin_key_hash: string;
  shop_key_hash: string;
  password_hash: string;
  role: string;
  is_authorized: number;
  created_at: number;
  updated_at: number;
}

interface OtpChallengeRow {
  id: string;
  account_id: number;
  email: string;
  purpose: string;
  otp_hmac: string;
  expires_at: number;
  last_sent_at: number;
  attempts: number;
  consumed: number;
  created_at: number;
}

interface AuthenticatedRequest extends Request {
  adminAccount?: AdminAccountRow;
  sessionTokenHash?: string;
  adminVerified?: boolean;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function computeOtpHmac(challengeId: string, otp: string): string {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${challengeId}:${otp}`)
    .digest('hex');
}

function verifyOtpHmac(challengeId: string, otp: string, expectedHex: string): boolean {
  const actualHex = computeOtpHmac(challengeId, otp);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

// One-time startup migration: promote any legacy aa_shopkey into hashed permanent admin_key_hash and wipe plaintext column
{
  const legacyRows = db
    .prepare("SELECT id, aa_shopkey, admin_key_hash FROM admin_accounts WHERE aa_shopkey != ''")
    .all() as { id: number; aa_shopkey: string; admin_key_hash: string }[];
  for (const row of legacyRows) {
    if (!row.admin_key_hash && row.aa_shopkey) {
      db.prepare("UPDATE admin_accounts SET admin_key_hash = ?, aa_shopkey = '', updated_at = ? WHERE id = ?").run(
        hashPassword(row.aa_shopkey),
        Date.now(),
        row.id
      );
    } else {
      db.prepare("UPDATE admin_accounts SET aa_shopkey = '', updated_at = ? WHERE id = ?").run(Date.now(), row.id);
    }
  }
}

function verifySpecialAdminKey(
  account: AdminAccountRow,
  providedKey: string
): { ok: boolean; error?: string } {
  const cleanKey = providedKey.trim();
  if (!cleanKey) {
    return { ok: false, error: 'Permanent Admin Key is required.' };
  }

  const envAdminKey = (process.env.ADMIN_MASTER_KEY || process.env.ADMIN_KEY)?.trim();
  if (envAdminKey) {
    const providedDigest = crypto.createHash('sha256').update(cleanKey).digest();
    const expectedDigest = crypto.createHash('sha256').update(envAdminKey).digest();
    if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) {
      return { ok: false, error: 'Invalid Permanent Admin Key.' };
    }
    return { ok: true };
  }

  if (account.admin_key_hash) {
    if (!verifyPassword(cleanKey, account.admin_key_hash)) {
      return { ok: false, error: 'Invalid Permanent Admin Key.' };
    }
    return { ok: true };
  }

  return {
    ok: false,
    error:
      'No Permanent Admin Key is configured yet. Set a Permanent Admin Key in Owner Profile or configure ADMIN_MASTER_KEY on the server.',
  };
}

function sanitizeAccount(row: AdminAccountRow) {
  const hasEnvAdminKey = Boolean((process.env.ADMIN_MASTER_KEY || process.env.ADMIN_KEY)?.trim());
  return {
    id: row.id,
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    mobile: row.mobile,
    storeName: row.store_name,
    shopId: row.shop_id || 'main',
    hasAdminKey: Boolean(hasEnvAdminKey || row.admin_key_hash),
    hasShopKey: Boolean(row.shop_key_hash),
    role: row.role,
    createdAt: row.created_at,
  };
}

function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
    process.env.SMTP_HOST.trim().length > 0 &&
    (process.env.SMTP_ALLOW_UNAUTH === 'true' ||
      (process.env.SMTP_USER && process.env.SMTP_PASS))
  );
}

async function sendOtpEmail(toEmail: string, fullName: string, otp: string, purpose: 'login' | 'reset_password'): Promise<void> {
  if (!isSmtpConfigured()) {
    const err = new Error('Email OTP delivery requires SMTP_HOST, SMTP_USER, and SMTP_PASS configured on the server.');
    (err as Error & { code?: string }).code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const port = Number(process.env.SMTP_PORT) || 465;
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  const transportConfig: Record<string, unknown> = {
    host: process.env.SMTP_HOST,
    port,
    secure,
  };

  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    transportConfig.auth = {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    };
  }

  if (process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'false') {
    transportConfig.tls = { rejectUnauthorized: false };
  }

  const transporter = nodemailer.createTransport(transportConfig as Parameters<typeof nodemailer.createTransport>[0]);
  const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@grocerypartner.app';
  const actionLabel = purpose === 'login' ? 'Sign-In Verification' : 'Password Reset';

  await transporter.sendMail({
    from,
    to: toEmail,
    subject: `Grocery Partner — ${actionLabel} Code (${otp})`,
    text: `Hello ${fullName},\n\nYour 6-digit Grocery Partner ${actionLabel.toLowerCase()} OTP is: ${otp}\n\nThis code expires in 5 minutes. Never share this code with anyone.\n\nIf you did not request this, change your store password immediately.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 14px; background: #ffffff;">
        <div style="color: #16a34a; font-weight: 700; font-size: 16px; margin-bottom: 16px;">Grocery Partner</div>
        <h2 style="margin: 0 0 10px; font-size: 20px; color: #0f172a;">${actionLabel}</h2>
        <p style="margin: 0 0 20px; font-size: 14px; color: #475569; line-height: 1.5;">
          Hello ${fullName.replace(/[<>&"]/g, '')}, use the verification code below to continue. It expires in <strong>5 minutes</strong>.
        </p>
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 18px; text-align: center; letter-spacing: 8px; font-size: 30px; font-weight: 700; color: #15803d; font-family: monospace;">
          ${otp}
        </div>
        <p style="margin: 20px 0 0; font-size: 12px; color: #64748b;">
          If you did not initiate this request, secure your store owner account immediately.
        </p>
      </div>
    `,
  });
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const session = db
    .prepare('SELECT account_id, expires_at, admin_verified FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { account_id: number; expires_at: number; admin_verified?: number } | undefined;

  if (!session || session.expires_at < now) {
    if (session) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const account = db
    .prepare('SELECT * FROM admin_accounts WHERE id = ?')
    .get(session.account_id) as AdminAccountRow | undefined;

  if (!account || account.is_authorized !== 1) {
    res.status(403).json({ error: 'Owner account is not authorized.' });
    return;
  }

  req.adminAccount = account;
  req.sessionTokenHash = tokenHash;
  req.adminVerified = session.admin_verified === 1;
  next();
}

const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB per uploaded image

function detectImageExtension(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  // GIF: GIF87a / GIF89a
  if (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a') {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Serve uploaded product/category images safely
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const filename = req.params.filename || '';
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const resolved = path.resolve(uploadsDir, filename);
    if (!resolved.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved);
  });

  // Authenticated 5 MB product/category image upload space
  app.post(
    '/api/uploads/image',
    requireAuth,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
      limit: MAX_IMAGE_UPLOAD_BYTES + 4096,
    }),
    (req: AuthenticatedRequest, res: Response) => {
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Empty image payload. Please choose a JPG, PNG, or WebP photo up to 5 MB.' });
        return;
      }
      if (bodyBuf.length > MAX_IMAGE_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Image exceeds the 5 MB upload space limit.' });
        return;
      }
      const ext = detectImageExtension(bodyBuf);
      if (!ext) {
        res.status(400).json({ error: 'Unsupported image format. Please upload a valid JPG, PNG, WebP, or GIF image.' });
        return;
      }
      const safeFilename = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const targetPath = path.join(uploadsDir, safeFilename);
      fs.writeFileSync(targetPath, bodyBuf);
      res.status(201).json({
        url: `/uploads/${safeFilename}`,
        sizeBytes: bodyBuf.length,
        maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      });
    }
  );

  // Health & bootstrap status
  app.get('/api/health', (_req: Request, res: Response) => {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM admin_accounts').get() as { cnt: number };
    res.json({
      ok: true,
      smtpConfigured: isSmtpConfigured(),
      hasOwner: countRow.cnt > 0,
      hasEnvAdminKey: Boolean((process.env.ADMIN_MASTER_KEY || process.env.ADMIN_KEY)?.trim()),
    });
  });

  // 1. Admin Registration
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const userIdRaw = typeof body.userId === 'string' ? body.userId.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const mobile = typeof body.mobile === 'string' ? body.mobile.trim() : '';
    const isPlatformAdmin = body.isPlatformAdmin === true;
    const rawStoreName = typeof body.storeName === 'string' ? body.storeName.trim() : '';
    const rawShopId = typeof body.shopId === 'string' ? body.shopId.trim() : '';
    const shopKey = typeof body.shopKey === 'string' ? body.shopKey.trim() : '';
    const adminKey = typeof body.adminKey === 'string' ? body.adminKey.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full Name must be between 2 and 100 characters.' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(userIdRaw)) {
      res.status(400).json({ error: 'User ID must be 3-40 characters (letters, numbers, _ or -).' });
      return;
    }
    if (rawShopId && !/^[a-zA-Z0-9_-]{2,64}$/.test(rawShopId)) {
      res.status(400).json({ error: 'Shop ID must be 2-64 characters (letters, numbers, _ or -).' });
      return;
    }
    if (shopKey && (shopKey.length < 6 || shopKey.length > 64)) {
      res.status(400).json({ error: 'Shop Key must be 6-64 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
      res.status(400).json({ error: 'Please enter a valid Email ID.' });
      return;
    }
    if (!/^[+\d][\d\s()-]{6,20}$/.test(mobile)) {
      res.status(400).json({ error: 'Please enter a valid Mobile Number.' });
      return;
    }
    if (adminKey && (adminKey.length < 6 || adminKey.length > 64)) {
      res.status(400).json({ error: 'Permanent Admin Key must be 6-64 characters.' });
      return;
    }

    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM admin_accounts').get() as { cnt: number }).cnt;
    const hasEnvAdminKey = Boolean((process.env.ADMIN_MASTER_KEY || process.env.ADMIN_KEY)?.trim());
    if ((existingCount === 0 || isPlatformAdmin) && !hasEnvAdminKey && adminKey.length < 6) {
      res.status(400).json({ error: 'A Permanent Admin Key (min. 6 characters) is required for Admin setup.' });
      return;
    }

    let role = 'owner';

    if (existingCount > 0) {
      role = 'partner';
      const envInvite = process.env.ADMIN_INVITE_CODE?.trim();
      let inviteValid = Boolean(envInvite && inviteCode && inviteCode === envInvite);

      if (!inviteValid && inviteCode) {
        const codeHash = hashToken(inviteCode);
        const inviteRow = db
          .prepare('SELECT code_hash, expires_at, used FROM owner_invites WHERE code_hash = ?')
          .get(codeHash) as { code_hash: string; expires_at: number; used: number } | undefined;
        if (inviteRow && inviteRow.used === 0 && inviteRow.expires_at > Date.now()) {
          db.prepare('UPDATE owner_invites SET used = 1 WHERE code_hash = ?').run(codeHash);
          inviteValid = true;
        }
      }

      if (!inviteValid) {
        res.status(403).json({
          error: 'Only authorized shop owners can register additional accounts. Provide a valid Owner Invite Code.',
        });
        return;
      }
    }

    const dupUser = db
      .prepare('SELECT id FROM admin_accounts WHERE LOWER(user_id) = LOWER(?) OR LOWER(email) = LOWER(?)')
      .get(userIdRaw, email);

    if (dupUser) {
      res.status(409).json({ error: 'An owner account with that User ID or Email ID already exists.' });
      return;
    }

    const storeName = rawStoreName || 'FreshKirana Store';

    const assignedShopId =
      rawShopId || (existingCount === 0 ? 'main' : `shop_${userIdRaw.toLowerCase().slice(0, 48)}`);

    const now = Date.now();
    const passwordHash = hashPassword(password);
    const adminKeyHash = adminKey ? hashPassword(adminKey) : '';
    const shopKeyHash = shopKey ? hashPassword(shopKey) : '';

    const result = db
      .prepare(
        `INSERT INTO admin_accounts (user_id, full_name, email, mobile, store_name, shop_id, aa_shopkey, admin_key_hash, shop_key_hash, password_hash, role, is_authorized, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        userIdRaw,
        fullName,
        email,
        mobile,
        storeName,
        assignedShopId,
        adminKeyHash,
        shopKeyHash,
        passwordHash,
        role,
        now,
        now
      );

    const created = db
      .prepare('SELECT * FROM admin_accounts WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as AdminAccountRow;

    res.status(201).json({
      message: 'Account registered with your Permanent Admin Key. You can sign in using Admin Login.',
      account: sanitizeAccount(created),
    });
  });

  // 1b. Dedicated Admin Login with Special Admin Key (Password + Special Admin Key, server-verified)
  app.post('/api/auth/admin-login', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const adminKey = typeof body.adminKey === 'string' ? body.adminKey : '';

    if (!identifier || !password || !adminKey.trim()) {
      res.status(400).json({ error: 'Admin Email/User ID, Password, and Special Admin Key are required.' });
      return;
    }

    const ownerCount = (db.prepare('SELECT COUNT(*) as cnt FROM admin_accounts').get() as { cnt: number }).cnt;
    if (ownerCount === 0) {
      res.status(401).json({
        error: 'No Store Owner account is registered yet. Please click Register to create the primary Store Owner account first.',
        code: 'NO_OWNER_REGISTERED',
      });
      return;
    }

    const account = db
      .prepare('SELECT * FROM admin_accounts WHERE LOWER(user_id) = LOWER(?) OR LOWER(email) = LOWER(?)')
      .get(identifier, identifier) as AdminAccountRow | undefined;

    if (!account || !verifyPassword(password, account.password_hash)) {
      res.status(401).json({ error: 'Invalid Admin credentials.' });
      return;
    }

    if (account.is_authorized !== 1 || (account.role !== 'owner' && account.role !== 'manager')) {
      res.status(403).json({ error: 'Access denied: Admin privileges required.' });
      return;
    }

    const keyCheck = verifySpecialAdminKey(account, adminKey);
    if (!keyCheck.ok) {
      res.status(403).json({ error: keyCheck.error || 'Invalid Special Admin Key.' });
      return;
    }

    const now = Date.now();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    db.prepare(
      'INSERT INTO sessions (token_hash, account_id, expires_at, created_at, admin_verified) VALUES (?, ?, ?, ?, 1)'
    ).run(tokenHash, account.id, now + SESSION_TTL_MS, now);

    res.json({
      token: rawToken,
      expiresAt: now + SESSION_TTL_MS,
      adminVerified: true,
      account: sanitizeAccount(account),
    });
  });

  // 2. Login Step 1: Verify User ID/Email + Password & Send 6-Digit Email OTP
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown>;
      const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!identifier || !password) {
        res.status(400).json({ error: 'User ID or Email ID and Password are required.' });
        return;
      }

      const ownerCount = (db.prepare('SELECT COUNT(*) as cnt FROM admin_accounts').get() as { cnt: number }).cnt;
      if (ownerCount === 0) {
        res.status(401).json({
          error: 'No Store Owner account is registered yet. Please click Register to create the primary Store Owner account first.',
          code: 'NO_OWNER_REGISTERED',
        });
        return;
      }

      const account = db
        .prepare('SELECT * FROM admin_accounts WHERE LOWER(user_id) = LOWER(?) OR LOWER(email) = LOWER(?)')
        .get(identifier, identifier) as AdminAccountRow | undefined;

      if (!account || !verifyPassword(password, account.password_hash)) {
        res.status(401).json({ error: 'Invalid User ID/Email or Password.' });
        return;
      }

      if (account.is_authorized !== 1) {
        res.status(403).json({ error: 'Your account is not authorized for store admin access.' });
        return;
      }

      const challengeId = crypto.randomUUID();
      const otp = crypto.randomInt(100000, 1000000).toString();
      const now = Date.now();
      const otpHmac = computeOtpHmac(challengeId, otp);

      await sendOtpEmail(account.email, account.full_name, otp, 'login');

      // Invalidate older unconsumed login challenges for this account
      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE account_id = ? AND purpose = ? AND consumed = 0').run(
        account.id,
        'login'
      );

      db.prepare(
        `INSERT INTO otp_challenges (id, account_id, email, purpose, otp_hmac, expires_at, last_sent_at, attempts, consumed, created_at)
         VALUES (?, ?, ?, 'login', ?, ?, ?, 0, 0, ?)`
      ).run(challengeId, account.id, account.email, otpHmac, now + OTP_TTL_MS, now, now);

      res.json({
        challengeId,
        maskedEmail: maskEmail(account.email),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'SMTP_NOT_CONFIGURED') {
        res.status(503).json({ error: e.message, code: 'SMTP_NOT_CONFIGURED' });
        return;
      }
      console.error('Login OTP dispatch error:', e);
      res.status(500).json({ error: 'Failed to send verification OTP email. Check SMTP settings.' });
    }
  });

  // 3. Login Step 2: Verify 6-Digit Email OTP
  app.post('/api/auth/verify-otp', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';

    if (!challengeId || !/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter a valid 6-digit OTP.' });
      return;
    }

    const challenge = db
      .prepare('SELECT * FROM otp_challenges WHERE id = ? AND purpose = ?')
      .get(challengeId, 'login') as OtpChallengeRow | undefined;

    if (!challenge || challenge.consumed === 1) {
      res.status(400).json({ error: 'OTP session is invalid or already used. Please sign in again.' });
      return;
    }

    const now = Date.now();
    if (now > challenge.expires_at) {
      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
      res.status(400).json({ error: 'OTP has expired (5-minute limit). Request a new OTP.' });
      return;
    }

    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
      res.status(429).json({ error: 'Too many incorrect OTP attempts. Please restart sign-in.' });
      return;
    }

    const nextAttempts = challenge.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE id = ?').run(nextAttempts, challengeId);

    if (!verifyOtpHmac(challengeId, otp, challenge.otp_hmac)) {
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
        res.status(429).json({ error: 'Maximum incorrect attempts reached. Challenge locked.' });
        return;
      }
      res.status(401).json({
        error: `Incorrect OTP. ${MAX_OTP_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
        attemptsRemaining: MAX_OTP_ATTEMPTS - nextAttempts,
      });
      return;
    }

    db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);

    const account = db
      .prepare('SELECT * FROM admin_accounts WHERE id = ?')
      .get(challenge.account_id) as AdminAccountRow | undefined;

    if (!account || account.is_authorized !== 1) {
      res.status(403).json({ error: 'Account is not authorized.' });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    db.prepare('INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      account.id,
      now + SESSION_TTL_MS,
      now
    );

    res.json({
      token: rawToken,
      expiresAt: now + SESSION_TTL_MS,
      account: sanitizeAccount(account),
    });
  });

  // 4. Resend OTP with 60s Cooldown
  app.post('/api/auth/resend-otp', async (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown>;
      const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';

      const challenge = db
        .prepare('SELECT * FROM otp_challenges WHERE id = ?')
        .get(challengeId) as OtpChallengeRow | undefined;

      if (!challenge || challenge.consumed === 1) {
        res.status(400).json({ error: 'OTP session is no longer active. Please restart.' });
        return;
      }

      const now = Date.now();
      const elapsed = now - challenge.last_sent_at;
      if (elapsed < RESEND_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
        res.status(429).json({
          error: `Please wait ${retryAfterSeconds}s before requesting another OTP.`,
          retryAfterSeconds,
        });
        return;
      }

      const account = db
        .prepare('SELECT * FROM admin_accounts WHERE id = ?')
        .get(challenge.account_id) as AdminAccountRow | undefined;

      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const newOtp = crypto.randomInt(100000, 1000000).toString();
      const newHmac = computeOtpHmac(challengeId, newOtp);
      const purpose = challenge.purpose === 'reset_password' ? 'reset_password' : 'login';

      await sendOtpEmail(account.email, account.full_name, newOtp, purpose);

      db.prepare(
        'UPDATE otp_challenges SET otp_hmac = ?, expires_at = ?, last_sent_at = ?, attempts = 0 WHERE id = ?'
      ).run(newHmac, now + OTP_TTL_MS, now, challengeId);

      res.json({
        challengeId,
        maskedEmail: maskEmail(account.email),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'SMTP_NOT_CONFIGURED') {
        res.status(503).json({ error: e.message, code: 'SMTP_NOT_CONFIGURED' });
        return;
      }
      console.error('Resend OTP error:', e);
      res.status(500).json({ error: 'Unable to resend OTP email.' });
    }
  });

  // 5. Forgot Password Step 1: Send Reset OTP
  app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown>;
      const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';

      if (!identifier) {
        res.status(400).json({ error: 'Enter your registered User ID or Email ID.' });
        return;
      }

      const account = db
        .prepare('SELECT * FROM admin_accounts WHERE LOWER(user_id) = LOWER(?) OR LOWER(email) = LOWER(?)')
        .get(identifier, identifier) as AdminAccountRow | undefined;

      if (!account || account.is_authorized !== 1) {
        res.status(404).json({ error: 'No authorized owner account found for that User ID or Email ID.' });
        return;
      }

      const challengeId = crypto.randomUUID();
      const otp = crypto.randomInt(100000, 1000000).toString();
      const now = Date.now();
      const otpHmac = computeOtpHmac(challengeId, otp);

      await sendOtpEmail(account.email, account.full_name, otp, 'reset_password');

      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE account_id = ? AND purpose = ? AND consumed = 0').run(
        account.id,
        'reset_password'
      );

      db.prepare(
        `INSERT INTO otp_challenges (id, account_id, email, purpose, otp_hmac, expires_at, last_sent_at, attempts, consumed, created_at)
         VALUES (?, ?, ?, 'reset_password', ?, ?, ?, 0, 0, ?)`
      ).run(challengeId, account.id, account.email, otpHmac, now + OTP_TTL_MS, now, now);

      res.json({
        challengeId,
        maskedEmail: maskEmail(account.email),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'SMTP_NOT_CONFIGURED') {
        res.status(503).json({ error: e.message, code: 'SMTP_NOT_CONFIGURED' });
        return;
      }
      console.error('Forgot password OTP error:', e);
      res.status(500).json({ error: 'Failed to send password reset OTP.' });
    }
  });

  // 6. Forgot Password Step 2: Verify Reset OTP & Set New Password
  app.post('/api/auth/reset-password', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!challengeId || !/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter a valid 6-digit OTP.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const challenge = db
      .prepare('SELECT * FROM otp_challenges WHERE id = ? AND purpose = ?')
      .get(challengeId, 'reset_password') as OtpChallengeRow | undefined;

    if (!challenge || challenge.consumed === 1) {
      res.status(400).json({ error: 'Reset OTP session is invalid or expired.' });
      return;
    }

    const now = Date.now();
    if (now > challenge.expires_at) {
      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
      res.status(400).json({ error: 'OTP has expired. Request a new reset code.' });
      return;
    }

    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
      res.status(429).json({ error: 'Maximum OTP attempts exceeded.' });
      return;
    }

    const nextAttempts = challenge.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE id = ?').run(nextAttempts, challengeId);

    if (!verifyOtpHmac(challengeId, otp, challenge.otp_hmac)) {
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);
      }
      res.status(401).json({
        error: `Invalid OTP. ${Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts)} attempt(s) remaining.`,
      });
      return;
    }

    db.prepare('UPDATE otp_challenges SET consumed = 1 WHERE id = ?').run(challengeId);

    const newHash = hashPassword(newPassword);
    db.prepare('UPDATE admin_accounts SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      newHash,
      now,
      challenge.account_id
    );
    // Revoke active sessions after password reset
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(challenge.account_id);

    res.json({ message: 'Password updated successfully. You can now sign in.' });
  });

  // 7. Authenticated Profile, Special Admin Key & Password Management
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      account: sanitizeAccount(req.adminAccount!),
      adminVerified: Boolean(req.adminVerified),
    });
  });

  app.post('/api/auth/verify-admin-key', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const adminKey = typeof body.adminKey === 'string' ? body.adminKey : '';
    if (req.adminAccount!.role !== 'owner' && req.adminAccount!.role !== 'manager') {
      res.status(403).json({ error: 'Only authorized Admins can unlock the Admin Control Center.' });
      return;
    }
    const keyCheck = verifySpecialAdminKey(req.adminAccount!, adminKey);
    if (!keyCheck.ok) {
      res.status(403).json({ error: keyCheck.error || 'Invalid Special Admin Key.' });
      return;
    }
    db.prepare('UPDATE sessions SET admin_verified = 1 WHERE token_hash = ?').run(req.sessionTokenHash!);
    res.json({ adminVerified: true });
  });

  app.post('/api/auth/lock-admin', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    db.prepare('UPDATE sessions SET admin_verified = 0 WHERE token_hash = ?').run(req.sessionTokenHash!);
    res.json({ adminVerified: false });
  });

  app.post('/api/auth/set-admin-key', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.adminAccount!.role !== 'owner') {
      res.status(403).json({ error: 'Only primary store owners can set or rotate the Special Admin Key.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const currentAdminKey = typeof body.currentAdminKey === 'string' ? body.currentAdminKey : '';
    const newAdminKey = typeof body.newAdminKey === 'string' ? body.newAdminKey.trim() : '';
    const confirmAdminKey = typeof body.confirmAdminKey === 'string' ? body.confirmAdminKey.trim() : '';

    if (!verifyPassword(currentPassword, req.adminAccount!.password_hash)) {
      res.status(401).json({ error: 'Current account password is incorrect.' });
      return;
    }
    if (req.adminAccount!.admin_key_hash) {
      if (!currentAdminKey || !verifyPassword(currentAdminKey, req.adminAccount!.admin_key_hash)) {
        res.status(403).json({ error: 'Current Special Admin Key is incorrect.' });
        return;
      }
    }
    if (newAdminKey.length < 6 || newAdminKey.length > 64) {
      res.status(400).json({ error: 'Special Admin Key must be 6-64 characters.' });
      return;
    }
    if (newAdminKey !== confirmAdminKey) {
      res.status(400).json({ error: 'Special Admin Keys do not match.' });
      return;
    }

    const now = Date.now();
    db.prepare('UPDATE admin_accounts SET admin_key_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newAdminKey),
      now,
      req.adminAccount!.id
    );
    const updated = db
      .prepare('SELECT * FROM admin_accounts WHERE id = ?')
      .get(req.adminAccount!.id) as unknown as AdminAccountRow;
    res.json({
      message: 'Special Admin Key updated securely.',
      account: sanitizeAccount(updated),
    });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const mobile = typeof body.mobile === 'string' ? body.mobile.trim() : '';
    const storeName = typeof body.storeName === 'string' ? body.storeName.trim() : '';
    const hasShopIdInBody = typeof body.shopId === 'string';
    const nextShopId = hasShopIdInBody
      ? (body.shopId as string).trim()
      : req.adminAccount!.shop_id || 'main';

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full Name must be 2-100 characters.' });
      return;
    }
    if (!/^[+\d][\d\s()-]{6,20}$/.test(mobile)) {
      res.status(400).json({ error: 'Please enter a valid mobile number.' });
      return;
    }
    if (storeName.length < 2 || storeName.length > 120) {
      res.status(400).json({ error: 'Store Name must be 2-120 characters.' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(nextShopId)) {
      res.status(400).json({ error: 'Shop ID must be 2-64 characters (letters, numbers, _ or -).' });
      return;
    }

    const now = Date.now();
    db.prepare(
      'UPDATE admin_accounts SET full_name = ?, mobile = ?, store_name = ?, shop_id = ?, updated_at = ? WHERE id = ?'
    ).run(
      fullName,
      mobile,
      storeName,
      nextShopId,
      now,
      req.adminAccount!.id
    );

    const updated = db
      .prepare('SELECT * FROM admin_accounts WHERE id = ?')
      .get(req.adminAccount!.id) as unknown as AdminAccountRow;
    res.json({ account: sanitizeAccount(updated) });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!verifyPassword(currentPassword, req.adminAccount!.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'New passwords do not match.' });
      return;
    }

    const now = Date.now();
    db.prepare('UPDATE admin_accounts SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      now,
      req.adminAccount!.id
    );

    res.json({ message: 'Password changed successfully.' });
  });

  app.post('/api/auth/invite-code', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.adminAccount!.role !== 'owner') {
      res.status(403).json({ error: 'Only primary store owners can generate invite codes.' });
      return;
    }
    const rawCode = `GP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = Date.now();
    const expiresAt = now + 24 * 60 * 60 * 1000;
    db.prepare(
      'INSERT INTO owner_invites (code_hash, created_by, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)'
    ).run(hashToken(rawCode), req.adminAccount!.id, expiresAt, now);

    res.json({ inviteCode: rawCode, expiresAt });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    res.json({ message: 'Signed out securely.' });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    // In Cloud Run iframe previews HMR is disabled, so prevent Vite's dev client from opening a failing WebSocket.
    app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patchedCode = result.code.replace(
          /const transport = normalizeModuleRunnerTransport\([\s\S]*?\}\)\(\)\);/,
          'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patchedCode);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Grocery Partner server running on http://0.0.0.0:${PORT}`);
  });
}

// Allow importing createApp() in test scripts without auto-binding port
const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
