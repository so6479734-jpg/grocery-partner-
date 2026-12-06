# Grocery Partner — Complete Setup, Firebase Integration & Android APK Guide

## 1. Installed Dependency Versions
| Package | Version | Purpose |
| :--- | :--- | :--- |
| `react` / `react-dom` | `^19.0.1` | UI runtime |
| `firebase` | `^12.x` (see `package.json`) | Firebase Auth, Cloud Firestore, Storage, FCM |
| `express` | `^4.21.2` | Backend API & static/Vite server (port `3000`) |
| `nodemailer` | `^8.x` | Server-side SMTP 6-digit Email OTP delivery |
| `recharts` | `^3.x` | Daily / Weekly / Monthly revenue & order charts |
| `vite-plugin-pwa` | `^1.x` | Web App Manifest, Service Worker, offline caching |
| `lucide-react` | `^0.546.0` | Crisp UI icons |
| `tailwindcss` | `^4.3.3` | Utility styling |

## 2. Environment Variables (`.env` / AI Studio Secrets)
Add these variables in **Settings → Secrets** (or `.env` locally; never commit `.env`):

```env
# Required for server-side 6-digit Email OTP (Login & Forgot Password)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=your-store-email@gmail.com
SMTP_PASS=your-16-char-app-password
SMTP_FROM="Grocery Partner <your-store-email@gmail.com>"

# Optional: Invite code for authorizing additional co-owners/managers
ADMIN_INVITE_CODE=

# Optional: Web Push VAPID key from Firebase Console -> Project Settings -> Cloud Messaging
VITE_FIREBASE_VAPID_KEY=
```

## 3. Firebase Configuration & Security Rules
1. Provisioned Firebase project: **`gen-lang-client-07965881-cf287`**
   Firestore Database ID: **`ai-studio-f065e4fb-ebbb-42ea-9382-f51f7de8d1fd`**
2. **Enable Sign-In Providers in Firebase Console**:
   - Go to **Firebase Console → Authentication → Sign-in method**.
   - **Google** is enabled by default for owner authentication.
   - To also allow direct Firebase Email/Password linking during owner login, click **Add new provider → Email/Password → Enable → Save**.
3. **Enable Firebase Cloud Messaging (Push Notifications)**:
   - Go to **Project Settings → Cloud Messaging → Web Push certificates → Generate key pair**.
   - Copy the generated public VAPID key into `VITE_FIREBASE_VAPID_KEY`.
4. **Deploy Security Rules**:
   - Hardened rules are in `firestore.rules` (audited with `@firebase/eslint-plugin-security-rules`).

## 4. Connecting Your Existing Customer Grocery App (Same Firebase DB)
Configure your Customer App with the exact same `projectId`, `apiKey`, `appId`, and `firestoreDatabaseId` from `firebase-applet-config.json`.

Write customer orders directly to `/orders/{orderId}` with:
```json
{
  "orderNumber": "ORD-1042",
  "customerId": "<firebaseAuthUid>",
  "customerName": "Jane Doe",
  "customerPhone": "+15551234567",
  "deliveryAddress": "221B Oak Street, Apt 4",
  "totalAmount": 42.50,
  "paymentMethod": "UPI",
  "paymentStatus": "paid",
  "status": "new",
  "itemCount": 2,
  "items": [
    {
      "productId": "prod_1",
      "productName": "Organic Tomatoes",
      "productImage": "https://...",
      "quantity": 2,
      "price": 5.00
    }
  ],
  "createdAt": "<serverTimestamp>",
  "updatedAt": "<serverTimestamp>"
}
```
When the store owner clicks **Accept Order**, **Start Preparing**, **Ready for Delivery**, **Out for Delivery**, or **Order Completed**, Grocery Partner updates `orders/{orderId}.status` in real time, and your Customer App tracking listener updates automatically.

### Migrating from a Different Database
If your existing Customer App currently uses MySQL/PostgreSQL/MongoDB/Supabase:
1. Export existing `categories`, `products`, `customers`, and `orders` as JSON.
2. Import them into Firestore using the field names in `firebase-blueprint.json`.
3. Replace your Customer App checkout write & order-tracking listener with the shared Firestore `orders` collection above.

## 5. Building the Android APK (Capacitor)
```bash
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Grocery Partner" com.grocerypartner.admin --web-dir dist
npx cap add android
npx cap sync android
npx cap open android
```
Inside Android Studio, choose **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or configure your Release Keystore via **Build → Generate Signed Bundle / APK**).
