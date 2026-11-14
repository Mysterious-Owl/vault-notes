// Fingerprint / face unlock via WebAuthn passkeys + the PRF extension.
//
//   passkey (biometric) --PRF(salt)--> 32 secret bytes --HKDF--> device KEK
//   vault data key (DEK) --AES-GCM wrap with device KEK--> stored on THIS device only
//
// - The passphrase is never stored. The device record is useless without the
//   passkey, and the passkey only releases the PRF secret after biometric /
//   screen-lock verification (userVerification: 'required').
// - If the passkey syncs to another device (e.g. Google Password Manager), that
//   device still has no wrapped key, so it can't unlock anything.
// - Nothing about this is sent to the server.

import { b64 } from './crypto.js';

const te = new TextEncoder();
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const storeKey = (uid) => `vn-bio:${uid}`;
const aad = (uid) => te.encode(`vault-notes:bio:v1:${uid}`);

const fail = (code, message) => Object.assign(new Error(message), { code });

export function bioApiAvailable() {
  return !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);
}

/** Does this device have a built-in authenticator (fingerprint/face/screen lock)? */
export async function platformAuthenticatorAvailable() {
  if (!bioApiAvailable()) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function bioRecord(uid) {
  try {
    const r = JSON.parse(localStorage.getItem(storeKey(uid)) || 'null');
    return r && r.v === 1 && r.credId && r.wrapped ? r : null;
  } catch {
    return null;
  }
}

export function clearBio(uid) {
  try { localStorage.removeItem(storeKey(uid)); } catch { /* ignore */ }
}

async function kekFromPrf(prfOutput, salt) {
  const ikm = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('vault-notes:bio-kek:v1') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

async function prfFromPasskey(credId, salt) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: rand(32),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: credId }],
      userVerification: 'required',
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const out = assertion?.getClientExtensionResults?.().prf?.results?.first;
  if (!out) throw fail('prf-unsupported', 'This device’s passkeys can’t be used for unlocking (no PRF support).');
  return out;
}

/**
 * Register a passkey on this device and store the vault key wrapped by it.
 * @param {CryptoKey} dek  extractable vault data key (unwrapped with the passphrase)
 */
export async function enableBio({ uid, email, dek }) {
  if (!(await platformAuthenticatorAvailable())) {
    throw fail('no-platform', 'No fingerprint, face or screen-lock authenticator is available on this device.');
  }
  const salt = rand(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Vault Notes', id: location.hostname },
      user: { id: rand(16), name: email, displayName: `Vault Notes · ${email}` },
      challenge: rand(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required' },
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const orphanHint = ' A passkey named “Vault Notes” was created; you can delete it from your password manager.';
  const ext = cred.getClientExtensionResults?.() || {};
  if (ext.prf && ext.prf.enabled === false) {
    throw fail('prf-unsupported', `This device’s passkeys can’t be used for unlocking (no PRF support).${orphanHint}`);
  }
  // Some platforms return the PRF output at creation; others need one assertion.
  let out = ext.prf?.results?.first;
  if (!out) {
    try {
      out = await prfFromPasskey(cred.rawId, salt);
    } catch (err) {
      if (err.code === 'prf-unsupported') err.message += orphanHint;
      throw err;
    }
  }
  const kek = await kekFromPrf(out, salt);
  const iv = rand(12);
  const wrapped = await crypto.subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv, additionalData: aad(uid) });
  const record = { v: 1, credId: b64.enc(cred.rawId), salt: b64.enc(salt), iv: b64.enc(iv), wrapped: b64.enc(wrapped), created: Date.now() };
  localStorage.setItem(storeKey(uid), JSON.stringify(record));
  return record;
}

/** Biometric prompt → non-extractable vault key. */
export async function unlockWithBio(uid) {
  const r = bioRecord(uid);
  if (!r) throw fail('no-record', 'Fingerprint unlock isn’t set up on this device.');
  const salt = b64.dec(r.salt);
  const out = await prfFromPasskey(b64.dec(r.credId), salt);
  const kek = await kekFromPrf(out, salt);
  try {
    return await crypto.subtle.unwrapKey(
      'raw', b64.dec(r.wrapped), kek,
      { name: 'AES-GCM', iv: b64.dec(r.iv), additionalData: aad(uid) },
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  } catch {
    throw fail('bad-record', 'The fingerprint key on this device is no longer valid. Use your passphrase and set it up again.');
  }
}
