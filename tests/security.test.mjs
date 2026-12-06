import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const appTsxText = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
const storefrontText = fs.readFileSync(
  path.join(ROOT, 'src/components/CustomerStorefront.tsx'),
  'utf8'
);
const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')
);

function extractMatchBlock(source, matchHeader) {
  const idx = source.indexOf(matchHeader);
  assert.notEqual(idx, -1, `Expected rule block ${matchHeader} to exist`);
  const braceStart = source.indexOf('{', idx + matchHeader.length);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(idx, i + 1);
      }
    }
  }
  throw new Error(`Unclosed match block for ${matchHeader}`);
}

test('Firebase config preserves existing project and Firestore database', () => {
  assert.equal(firebaseConfig.projectId, 'gen-lang-client-07965881-cf287');
  assert.equal(
    firebaseConfig.firestoreDatabaseId,
    'ai-studio-f065e4fb-ebbb-42ea-9382-f51f7de8d1fd'
  );
});

test('Firestore rules enforce global deny-all, verified emails, and 3-role RBAC', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(
    rulesText,
    /function isEmailVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/
  );
  assert.match(rulesText, /function isBootstrappedAdmin\(\)\s*\{\s*return isEmailVerified\(\)/);
  assert.match(rulesText, /function isAdminRecord\(\)\s*\{\s*return isEmailVerified\(\)/);
  assert.match(rulesText, /function isShopPartner\(shopId\)/);
  assert.match(rulesText, /function isShopBlacklisted\(shopId\)/);
  assert.match(rulesText, /!isShopBlacklisted\(adminDoc\(\)\.shopId\)/);
  assert.match(rulesText, /!isShopBlacklisted\(shopId\)/);
});

test('Customers cannot escalate themselves to Admin, hijack main shop, or bypass shopId blacklists', () => {
  const adminsBlock = extractMatchBlock(rulesText, 'match /admins/{adminId}');
  assert.match(adminsBlock, /allow list:\s*if isAdmin\(\);/);
  assert.match(adminsBlock, /allow create:\s*if isEmailVerified\(\)[\s\S]*isBootstrappedAdmin\(\)/);
  assert.match(adminsBlock, /incoming\(\)\.role == existing\(\)\.role/);
  assert.match(adminsBlock, /incoming\(\)\.active == existing\(\)\.active/);

  const blacklistBlock = extractMatchBlock(rulesText, 'match /blacklisted_shops/{shopId}');
  assert.match(blacklistBlock, /allow get:\s*if isSignedIn\(\) && isValidId\(shopId\);/);
  assert.match(blacklistBlock, /allow list:\s*if isAdmin\(\) \|\| \(isSignedIn\(\) && resource\.data\.active == true\);/);
  assert.match(blacklistBlock, /allow create:\s*if isAdmin\(\)/);
  assert.match(blacklistBlock, /allow update:\s*if isAdmin\(\)/);
  assert.match(blacklistBlock, /allow delete:\s*if isAdmin\(\)/);

  const shopsBlock = extractMatchBlock(rulesText, 'match /shops/{shopId}');
  assert.match(shopsBlock, /shopId != 'main'[\s\S]*incoming\(\)\.ownerUid == request\.auth\.uid/);
  assert.match(shopsBlock, /incoming\(\)\.ownerUid == existing\(\)\.ownerUid/);
  assert.match(shopsBlock, /!isShopBlacklisted\(shopId\)/);
  assert.match(shopsBlock, /allow delete:\s*if isAdmin\(\)/);
});

test('Catalog rules allow customer & partner reads while restricting rate, stock, and catalog writes exclusively to Platform Admin', () => {
  const categoriesBlock = extractMatchBlock(rulesText, 'match /categories/{categoryId}');
  assert.match(categoriesBlock, /allow get:[^;]*isAdmin\(\)[^;]*existing\(\)\.isActive == true/);
  assert.match(categoriesBlock, /allow list:[^;]*isAdmin\(\)[^;]*resource\.data\.isActive == true/);
  assert.match(categoriesBlock, /allow create:\s*if isAdmin\(\)/);
  assert.equal(/allow create:[^;]*isShopPartner/.test(categoriesBlock), false);
  assert.match(categoriesBlock, /allow update:\s*if isAdmin\(\)/);
  assert.equal(/allow update:[^;]*isShopPartner/.test(categoriesBlock), false);
  assert.match(categoriesBlock, /allow delete:\s*if isAdmin\(\)/);
  assert.equal(/allow delete:[^;]*isShopPartner/.test(categoriesBlock), false);

  const productsBlock = extractMatchBlock(rulesText, 'match /products/{productId}');
  assert.match(productsBlock, /allow get:[^;]*isAdmin\(\)[^;]*existing\(\)\.isAvailable == true/);
  assert.match(productsBlock, /allow list:[^;]*isAdmin\(\)[^;]*resource\.data\.isAvailable == true/);
  assert.match(productsBlock, /allow create:\s*if isAdmin\(\)/);
  assert.equal(/allow create:[^;]*isShopPartner/.test(productsBlock), false);
  assert.match(productsBlock, /allow update:\s*if isAdmin\(\)/);
  assert.equal(/allow update:[^;]*isShopPartner/.test(productsBlock), false);
  assert.match(productsBlock, /allow delete:\s*if isAdmin\(\)/);
  assert.equal(/allow delete:[^;]*isShopPartner/.test(productsBlock), false);

  const marketPricesBlock = extractMatchBlock(rulesText, 'match /market_prices/{priceId}');
  assert.match(marketPricesBlock, /allow get:[^;]*isAdmin\(\)[^;]*existing\(\)\.isActive == true/);
  assert.match(marketPricesBlock, /allow list:[^;]*isAdmin\(\)[^;]*resource\.data\.isActive == true/);
  assert.match(marketPricesBlock, /allow create:\s*if isAdmin\(\)/);
  assert.match(marketPricesBlock, /incoming\(\)\.productId == priceId/);
  assert.match(marketPricesBlock, /incoming\(\)\.updatedBy == request\.auth\.uid/);
  assert.match(marketPricesBlock, /allow update:\s*if isAdmin\(\)/);
  assert.match(marketPricesBlock, /allow delete:\s*if isAdmin\(\)/);
  assert.equal(/allow (create|update|delete):[^;]*isShopPartner/.test(marketPricesBlock), false);

  const notificationsBlock = extractMatchBlock(rulesText, 'match /notifications/{notificationId}');
  assert.match(notificationsBlock, /resource\.data\.shopOwnerUid == request\.auth\.uid/);
  assert.match(notificationsBlock, /existsAfter\([\s\S]*orders\/\$\(incoming\(\)\.orderId\)\)/);
  assert.match(notificationsBlock, /incoming\(\)\.read == false/);

  const settingsBlock = extractMatchBlock(rulesText, 'match /storeSettings/{settingId}');
  assert.match(settingsBlock, /allow get:\s*if isSignedIn\(\) && isValidId\(settingId\)/);
  assert.match(settingsBlock, /allow list:\s*if isAdmin\(\)/);
  assert.match(settingsBlock, /allow create:\s*if isAdmin\(\)/);
  assert.match(settingsBlock, /allow update:\s*if isAdmin\(\)/);
  assert.match(settingsBlock, /allow delete:\s*if isAdmin\(\)/);
});

test('Orders isolate customers & partners by shopId, restrict order acceptance/fulfillment to Shop Owners, and keep Admin view-only', () => {
  const idemBlock = extractMatchBlock(rulesText, 'match /orderIdempotency/{idempotencyKey}');
  assert.match(idemBlock, /incoming\(\)\.customerId == request\.auth\.uid/);
  assert.match(idemBlock, /allow update, delete:\s*if false;/);

  const ordersBlock = extractMatchBlock(rulesText, 'match /orders/{orderId}');
  assert.match(ordersBlock, /allow get:[\s\S]*isAdmin\(\)[\s\S]*existing\(\)\.customerId == request\.auth\.uid/);
  assert.match(ordersBlock, /allow list:[\s\S]*isAdmin\(\)[\s\S]*resource\.data\.customerId == request\.auth\.uid/);
  assert.match(ordersBlock, /resource\.data\.shopId == adminDoc\(\)\.shopId/);
  assert.match(
    ordersBlock,
    /allow create:[\s\S]*incoming\(\)\.customerId == request\.auth\.uid[\s\S]*incoming\(\)\.status in \['new', 'pending', 'New', 'Pending'\]/
  );
  assert.match(ordersBlock, /!isShopBlacklisted\(incoming\(\)\.shopId\)/);
  assert.match(ordersBlock, /get\([\s\S]*shops\/\$\(incoming\(\)\.shopId\)\)\.data\.acceptingOrders == true/);
  assert.match(ordersBlock, /existsAfter\([\s\S]*orderIdempotency\/\$\(incoming\(\)\.idempotencyKey\)\)/);
  assert.equal(/allow (create|update|delete):[^;]*isAdmin\(\)/.test(ordersBlock), false);
  assert.match(
    ordersBlock,
    /existing\(\)\.shopOwnerUid == request\.auth\.uid[\s\S]*affectedKeys\(\)\.hasOnly\(\['status', 'paymentStatus', 'rejectionReason', 'notes', 'stockDeducted', 'updatedAt'\]\)/
  );
  assert.match(
    ordersBlock,
    /existing\(\)\.customerId == request\.auth\.uid[\s\S]*incoming\(\)\.status in \['cancelled', 'Cancelled'\]/
  );
  assert.match(ordersBlock, /allow delete:\s*if false;/);
});

test('CustomerStorefront & Partner App enforce real-time sync, cart reconciliation, shopId isolation, blacklists, and zero client secrets', () => {
  assert.match(appTsxText, /firebaseAdminStatus/);
  assert.match(appTsxText, /getDoc\(doc\(db, 'admins', firebaseUser\.uid\)\)/);
  assert.match(appTsxText, /firebaseAdminStatus !== 'authorized'/);
  assert.match(appTsxText, /signOutFirebase\(\)/);
  assert.match(appTsxText, /where\('shopId', '==', partnerShopId\)/);
  assert.match(appTsxText, /collection\(db, 'market_prices'\)/);
  assert.match(appTsxText, /collection\(db, 'notifications'\)/);
  assert.match(appTsxText, /blacklisted_shops/);
  assert.match(appTsxText, /displayStoreName/);
  assert.equal(/Platform Owner/.test(appTsxText), false);
  assert.match(appTsxText, /runTransaction\(db/);

  assert.match(storefrontText, /orderIdempotency/);
  assert.match(storefrontText, /runTransaction\(db/);
  assert.match(storefrontText, /where\('customerId', '==', firebaseUser\.uid\)/);
  assert.match(storefrontText, /where\('isAvailable', '==', true\)/);
  assert.match(storefrontText, /where\('isActive', '==', true\)/);
  assert.match(storefrontText, /collection\(db, 'market_prices'\)/);
  assert.match(storefrontText, /collection\(db, 'blacklisted_shops'\)/);
  assert.match(storefrontText, /doc\(db, 'notifications', `notif_\$\{orderId\}`\)/);

  const productsViewText = fs.readFileSync(
    path.join(ROOT, 'src/components/ProductsView.tsx'),
    'utf8'
  );
  assert.match(productsViewText, /doc\(db, 'market_prices'/);

  const authPortalText = fs.readFileSync(
    path.join(ROOT, 'src/components/AuthPortal.tsx'),
    'utf8'
  );
  assert.match(authPortalText, /Grocery Partner &amp; Store Command Center/);
  assert.equal(/Platform Owner/.test(authPortalText), false);
  assert.match(authPortalText, /Permanent Admin Key/);
  assert.equal(/aaShopkey|requiresAaShopkey/.test(authPortalText), false);

  const profileViewText = fs.readFileSync(
    path.join(ROOT, 'src/components/ProfileView.tsx'),
    'utf8'
  );
  assert.match(profileViewText, /Permanent Admin Key/);
  assert.equal(/aaShopkey/.test(profileViewText), false);

  const serverText = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.equal(/requiresAaShopkey|aaShopkey/.test(serverText), false);
  assert.match(serverText, /Permanent Admin Key/);

  const adminControlText = fs.readFileSync(
    path.join(ROOT, 'src/components/AdminControlView.tsx'),
    'utf8'
  );
  assert.match(adminControlText, /if \(!adminKeyVerified\)/);
  assert.match(adminControlText, /if \(!firebaseReady \|\| !firebaseUserUid\)/);
  assert.match(adminControlText, /doc\(db, 'market_prices'/);
  assert.match(adminControlText, /doc\(db, 'blacklisted_shops'/);
  assert.match(adminControlText, /applyBlacklistMutation/);

  const srcFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) srcFiles.push(full);
    }
  }
  walk(path.join(ROOT, 'src'));

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /VITE_.*(SECRET|PASSWORD|SMTP_PASS|PRIVATE_KEY|ADMIN_MASTER_KEY)/i.test(content),
      false,
      `Disallowed VITE secret in ${file}`
    );
    assert.equal(
      /(sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,})/.test(content),
      false,
      `Disallowed token literal in ${file}`
    );
  }
});

test('Backend protected auth routes reject unauthenticated requests without mutating data', async () => {
  const baseUrl = 'http://127.0.0.1:3000';
  const protectedEndpoints = [
    ['GET', '/api/auth/me'],
    ['PATCH', '/api/auth/profile'],
    ['POST', '/api/auth/change-password'],
    ['POST', '/api/auth/invite-code'],
    ['POST', '/api/auth/verify-admin-key'],
    ['POST', '/api/auth/lock-admin'],
    ['POST', '/api/auth/set-admin-key'],
    ['POST', '/api/uploads/image'],
    ['POST', '/api/auth/logout'],
  ];

  for (const [method, endpoint] of protectedEndpoints) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify({}),
    });
    assert.equal(res.status, 401, `${method} ${endpoint} must return 401 when unauthenticated`);
  }

  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'nonexistent@example.com', password: 'WrongPassword123!' }),
  });
  assert.equal(badLogin.status, 401, 'Invalid login must return 401');

  const missingAdminKey = await fetch(`${baseUrl}/api/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'nonexistent@example.com',
      password: 'WrongPassword123!',
      adminKey: '',
    }),
  });
  assert.equal(missingAdminKey.status, 400, 'Admin login without Special Admin Key must return 400');

  const badAdminLogin = await fetch(`${baseUrl}/api/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'nonexistent@example.com',
      password: 'WrongPassword123!',
      adminKey: 'WrongAdminKey',
    }),
  });
  assert.equal(badAdminLogin.status, 401, 'Invalid Admin login must return 401');

  const badOtp = await fetch(`${baseUrl}/api/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId: 'invalid-id', otp: '12' }),
  });
  assert.equal(badOtp.status, 400, 'Malformed OTP verification must return 400');

  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal('requiresAaShopkey' in healthJson, false, 'Shop Key flag must be removed from /api/health');
});
