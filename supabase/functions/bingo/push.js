// Web push (RFC 8291 encryption + RFC 8292 VAPID) using only WebCrypto.
const te = new TextEncoder(), S = globalThis.crypto.subtle;
export const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = { name: "ECDH", namedCurve: "P-256" }, DSA = { name: "ECDSA", namedCurve: "P-256" };

export async function newKeys() {
  const k = await S.generateKey(DSA, true, ["sign", "verify"]);
  return { pub: b64(await S.exportKey("raw", k.publicKey)), jwk: await S.exportKey("jwk", k.privateKey) };
}
async function hkdf(salt, ikm, info, len) {
  const k = await S.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await S.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
export async function encrypt(text, keys) {
  const ua = unb64(keys.p256dh), auth = unb64(keys.auth), me = await S.generateKey(EC, true, ["deriveBits"]);
  const pub = new Uint8Array(await S.exportKey("raw", me.publicKey));
  const shared = new Uint8Array(await S.deriveBits({ name: "ECDH", public: await S.importKey("raw", ua, EC, false, []) }, me.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode("WebPush: info\0"), ua, pub), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await S.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await S.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body); // record size 4096
}
export async function vapid(endpoint, keys, now = Date.now()) {
  const part = (o) => b64(te.encode(JSON.stringify(o)));
  const head = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://chrisalvey.github.io/bingo/" });
  const k = await S.importKey("jwk", keys.jwk, DSA, false, ["sign"]);
  return `vapid t=${head}.${b64(await S.sign({ name: "ECDSA", hash: "SHA-256" }, k, te.encode(head)))}, k=${keys.pub}`;
}
// Only real push services, so nobody can point our server at another address.
export function okEndpoint(u) {
  try { const x = new URL(u); return u.length < 1000 && x.protocol === "https:" && !x.port && /^(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(x.hostname); } catch { return false; }
}
// Returns "gone" when the phone has unsubscribed.
export async function send(sub, msg, keys, f = fetch) {
  const r = await f(sub.endpoint, { method: "POST", signal: AbortSignal.timeout(6000), body: await encrypt(JSON.stringify(msg), sub.keys),
    headers: { Authorization: await vapid(sub.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "1800", Urgency: "high" } });
  if (r.status === 404 || r.status === 410) return "gone";
  if (!r.ok) throw new Error(`push ${r.status} ${(await r.text()).slice(0, 200)}`);
  return "sent";
}
