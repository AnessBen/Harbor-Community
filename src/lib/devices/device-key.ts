import { getSecret, secretsSettled, setSecret } from "@/lib/secret-store";

/** Secret store entry of this device's private key. It never leaves the device. */
export const DEVICE_KEY = "harbor.device.pairing-key.v1";
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

type KeyPair = { privateKey: JsonWebKey; publicKey: string };
let pending: Promise<KeyPair | null> | null = null;

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isPublicKey(value: unknown): value is string {
  return typeof value === "string" && /^04[0-9a-f]{128}$/.test(value);
}

async function loadKeyPair(): Promise<KeyPair | null> {
  // Without the secret store settled a stored key would look missing and be replaced.
  if (!globalThis.crypto?.subtle || !secretsSettled()) return null;
  try {
    const saved = JSON.parse(getSecret(DEVICE_KEY) ?? "null") as KeyPair | null;
    if (saved?.privateKey && isPublicKey(saved.publicKey)) return saved;
  } catch {
    /* an unreadable key is replaced */
  }
  const pair = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
  const created: KeyPair = {
    privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
    publicKey: toHex(await crypto.subtle.exportKey("raw", pair.publicKey)),
  };
  setSecret(DEVICE_KEY, JSON.stringify(created));
  return created;
}

async function keyPair(): Promise<KeyPair | null> {
  pending ??= loadKeyPair();
  const pair = await pending.catch(() => null);
  if (!pair) pending = null;
  return pair;
}

export async function devicePublicKey(): Promise<string | null> {
  return (await keyPair())?.publicKey ?? null;
}

/**
 * The pairing token two devices of one account agree on. Each works it out from its own private key
 * and the other's public one, so the account only ever holds public keys.
 */
export async function derivePairToken(
  selfId: string,
  peerId: string,
  peerPublicKey: string,
): Promise<string | null> {
  const own = await keyPair();
  if (!own || !isPublicKey(peerPublicKey)) return null;
  try {
    const [mine, theirs] = await Promise.all([
      crypto.subtle.importKey("jwk", own.privateKey, CURVE, false, ["deriveBits"]),
      crypto.subtle.importKey("raw", fromHex(peerPublicKey), CURVE, false, []),
    ]);
    const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine, 256);
    const context = new TextEncoder().encode(`harbor-pair-v1|${[selfId, peerId].sort().join("|")}`);
    const input = new Uint8Array(secret.byteLength + context.length);
    input.set(new Uint8Array(secret));
    input.set(context, secret.byteLength);
    return toHex(await crypto.subtle.digest("SHA-256", input)).slice(0, 48);
  } catch {
    return null;
  }
}
