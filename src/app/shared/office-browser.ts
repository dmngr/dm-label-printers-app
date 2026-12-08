export interface OfficeSession {
  bearer: string;
  expires: number;
}

export async function makeOfficeRequest(now = Math.floor(Date.now() / 1000)) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  const deadline = now + 300;
  const bearer = `office1.${deadline}.${secret}`;
  return { bearer, publicRequest: await publicOfficeRequest(bearer), deadline };
}

export async function publicOfficeRequest(bearer: string): Promise<string> {
  const match = /^office1\.([1-9][0-9]{9})\.[A-Za-z0-9_-]{43}$/.exec(bearer);
  if (!match) throw Error('Invalid local office request');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bearer)));
  const digest = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  return `office1.${match[1]}.${digest}`;
}

export async function restoreOfficeRequest(bearer: string | null, now = Math.floor(Date.now() / 1000)) {
  if (!bearer) return;
  const deadline = Number(bearer.split('.')[1]);
  if (!Number.isSafeInteger(deadline) || deadline <= now || deadline > now + 300) return;
  return { bearer, deadline, publicRequest: await publicOfficeRequest(bearer) };
}

export function validOfficeSession(value: unknown, now = Math.floor(Date.now() / 1000)): value is OfficeSession {
  if (
    !value ||
    typeof value !== 'object' ||
    !('bearer' in value) ||
    typeof value.bearer !== 'string' ||
    !('expires' in value) ||
    typeof value.expires !== 'number' ||
    !Number.isSafeInteger(value.expires)
  )
    return false;
  const match = /^office1\.([1-9][0-9]{9})\.[A-Za-z0-9_-]{43}$/.exec(value.bearer);
  return !!match && value.expires > now && value.expires <= now + 900 && value.expires <= Number(match[1]) + 900;
}
