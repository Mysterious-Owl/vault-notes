// Vault Notes — client-side cryptography (Web Crypto API only).
//
//   passphrase --PBKDF2-SHA256--> KEK (AES-256-GCM, non-extractable)
//   DEK (random AES-256) --wrapped by KEK, AAD=uid--> stored in Firestore
//   note JSON --padded--> AES-256-GCM(DEK, random IV, AAD=uid+noteId) --> stored
//
// The DEK used during a session is imported as NON-extractable, so page code can
// use it but can never read the raw key bytes.

const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });

export const KDF_NAME = 'PBKDF2-SHA256';
export const KDF_ITERATIONS = 600_000; // OWASP 2023+ recommendation for PBKDF2-SHA256
const MIN_ITER = 300_000;
const MAX_ITER = 5_000_000;
const PAD_BLOCK = 256;

const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

export const b64 = {
  enc(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  },
  dec(str) {
    if (typeof str !== 'string') throw new TypeError('Expected base64 string');
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  },
};

const vaultAad = (uid) => te.encode(`vault-notes:vault:v1:${uid}`);
export const noteAad = (uid, noteId) => te.encode(`vault-notes:note:v1:${uid}:${noteId}`);

async function deriveKek(passphrase, salt, iterations) {
  const material = await crypto.subtle.importKey(
    'raw',
    te.encode(passphrase.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

function checkRecord(rec) {
  if (!rec || rec.v !== 1 || rec.kdf !== KDF_NAME) throw new Error('Unsupported vault format.');
  if (!Number.isInteger(rec.iter) || rec.iter < MIN_ITER || rec.iter > MAX_ITER) {
    throw new Error('Vault has invalid key-derivation parameters.');
  }
}

async function wrapWith(passphrase, dek, uid) {
  const salt = rand(16);
  const wrapIv = rand(12);
  const kek = await deriveKek(passphrase, salt, KDF_ITERATIONS);
  const wrapped = await crypto.subtle.wrapKey('raw', dek, kek, {
    name: 'AES-GCM',
    iv: wrapIv,
    additionalData: vaultAad(uid),
  });
  return {
    v: 1,
    kdf: KDF_NAME,
    iter: KDF_ITERATIONS,
    salt: b64.enc(salt),
    wrapIv: b64.enc(wrapIv),
    wrappedKey: b64.enc(wrapped),
  };
}

/** Unwrap the data key. Throws (OperationError) on a wrong passphrase or tampered record. */
export async function unlockVault(passphrase, record, uid, extractable = false) {
  checkRecord(record);
  const kek = await deriveKek(passphrase, b64.dec(record.salt), record.iter);
  return crypto.subtle.unwrapKey(
    'raw',
    b64.dec(record.wrappedKey),
    kek,
    { name: 'AES-GCM', iv: b64.dec(record.wrapIv), additionalData: vaultAad(uid) },
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

/** Create a brand-new vault. Returns the record to store and a non-extractable session key. */
export async function createVault(passphrase, uid) {
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const record = await wrapWith(passphrase, dek, uid);
  // Round-trip to prove the record works and to get a non-extractable handle.
  const key = await unlockVault(passphrase, record, uid, false);
  return { record, key };
}

/** Re-wrap the same data key under a new passphrase (notes don't need re-encryption). */
export async function rewrapVault(oldPassphrase, newPassphrase, record, uid) {
  const dek = await unlockVault(oldPassphrase, record, uid, true);
  return wrapWith(newPassphrase, dek, uid);
}

export async function encryptJson(key, obj, aad) {
  const bytes = te.encode(JSON.stringify(obj));
  // Pad with trailing spaces (valid JSON whitespace) to hide exact lengths.
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / PAD_BLOCK) * PAD_BLOCK).fill(0x20);
  padded.set(bytes);
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, padded);
  return { iv: b64.enc(iv), ct: b64.enc(ct) };
}

export async function decryptJson(key, { iv, ct }, aad) {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64.dec(iv), additionalData: aad },
    key,
    b64.dec(ct),
  );
  return JSON.parse(td.decode(pt));
}
