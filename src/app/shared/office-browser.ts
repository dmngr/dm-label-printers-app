export interface OfficeSession {
  bearer: string;
  expires: number;
  store: '193624';
}
export interface OfficeProof {
  request: string;
  publicKey: string;
  signature: string;
}
export function encode(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
const bearerPattern = /^office2\.([1-9][0-9]{9})\.[A-Za-z0-9_-]{43}$/;
export async function makeOfficeRequest(now = Math.floor(Date.now() / 1000)) {
  const secret = encode(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const deadline = now + 300;
  const bearer = `office2.${deadline}.${secret}`;
  return { bearer, publicRequest: await publicOfficeRequest(bearer), deadline };
}
export async function publicOfficeRequest(bearer: string) {
  const m = bearerPattern.exec(bearer);
  if (!m) throw Error('Invalid local office request');
  return 'office2.' + m[1] + '.' + hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bearer)));
}
export async function restoreOfficeRequest(bearer: string | null, now = Math.floor(Date.now() / 1000)) {
  if (!bearer || !bearerPattern.test(bearer)) return;
  const deadline = Number(bearer.split('.')[1]);
  if (deadline <= now || deadline > now + 300) return;
  return { bearer, deadline, publicRequest: await publicOfficeRequest(bearer) };
}
export function validOfficeSession(value: unknown, now = Math.floor(Date.now() / 1000)): value is OfficeSession {
  if (
    !value ||
    typeof value !== 'object' ||
    !('store' in value) ||
    value.store !== '193624' ||
    !('bearer' in value) ||
    typeof value.bearer !== 'string' ||
    !('expires' in value) ||
    typeof value.expires !== 'number' ||
    !Number.isSafeInteger(value.expires)
  )
    return false;
  const m = bearerPattern.exec(value.bearer);
  return !!m && value.expires > now && value.expires <= now + 900 && value.expires <= Number(m[1]) + 900;
}
export async function signOfficeRequest(keys: CryptoKeyPair, request: string): Promise<{ proof: OfficeProof; fingerprint: string }> {
  const publicDer = await crypto.subtle.exportKey('spki', keys.publicKey);
  const message = new TextEncoder().encode('label-ninja/DM-SOFT/193624/v2\n' + request);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, message);
  return {
    proof: { request, publicKey: encode(publicDer), signature: encode(signature) },
    fingerprint: hex(await crypto.subtle.digest('SHA-256', publicDer)),
  };
}
// add(), rather than put(), prevents two concurrent first launches from replacing the office identity.
export async function officeKeys(): Promise<CryptoKeyPair> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('label-ninja-office-identity', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  });
  const read = () =>
    new Promise<CryptoKeyPair | undefined>((resolve, reject) => {
      const r = db.transaction('keys').objectStore('keys').get('office');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  try {
    const current = await read();
    if (current) return current;
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    try {
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction('keys', 'readwrite');
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error);
        t.objectStore('keys').add(keys, 'office');
      });
    } catch (e) {
      if (!(e instanceof DOMException) || e.name !== 'ConstraintError') throw e;
    }
    const stored = await read();
    if (!stored) throw Error('Office key storage unavailable');
    return stored;
  } finally {
    db.close();
  }
}
