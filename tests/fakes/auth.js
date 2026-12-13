// Test-only stub of firebase/auth: one signed-in, verified user.
const user = {
  uid: 'test-uid',
  email: 'tester@example.com',
  emailVerified: true,
  getIdTokenResult: async () => ({ claims: { email_verified: true } }),
  getIdToken: async () => 'token',
  reload: async () => {},
};
let listener = null;
export const browserSessionPersistence = { type: 'SESSION' };
export const indexedDBLocalPersistence = { type: 'LOCAL' };
export async function setPersistence(auth, p) { window.__persistence = p.type; }
export function initializeAuth() { return { currentUser: user }; }
export function onAuthStateChanged(auth, cb) { listener = cb; setTimeout(() => cb(window.__signedOut ? null : user), 10); return () => {}; }
export async function signOut() { window.__signedOut = true; listener?.(null); }
export async function signInWithEmailAndPassword() { window.__signedOut = false; listener?.(user); }
export async function createUserWithEmailAndPassword() { return { user }; }
export async function sendEmailVerification() {}
export async function sendPasswordResetEmail() {}
export async function reauthenticateWithCredential() {}
export const EmailAuthProvider = { credential: () => ({}) };
export async function applyActionCode() {}
export async function verifyPasswordResetCode() { return user.email; }
export async function confirmPasswordReset() {}
