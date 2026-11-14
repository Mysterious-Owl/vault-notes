import { initializeApp } from 'firebase/app';
import { initializeAuth, browserSessionPersistence } from 'firebase/auth';
import { initializeFirestore, memoryLocalCache } from 'firebase/firestore';

let services;

export function getServices() {
  if (services) return services;
  const env = import.meta.env;
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };
  const missing = Object.entries(config).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    throw new Error(`Firebase is not configured. Copy .env.example to .env.local and fill in: ${missing.join(', ')}. Then rebuild.`);
  }

  const app = initializeApp(config);

  // Session persistence: closing the tab signs you out.
  // No popupRedirectResolver → the SDK never loads iframes or third-party scripts.
  const auth = initializeAuth(app, { persistence: browserSessionPersistence });

  // Memory-only cache: nothing (not even ciphertext) is persisted in IndexedDB.
  const db = initializeFirestore(app, { localCache: memoryLocalCache() });

  services = { app, auth, db };
  return services;
}
