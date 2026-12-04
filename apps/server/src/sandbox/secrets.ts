// Sandbox secrets at rest.
// - Each visitor's agent session key is encrypted with AES-256-GCM under a server secret
//   (SANDBOX_SESSION_SECRET_PATH, default .sandbox/session-secret.key, 32 random bytes as hex) and
//   decrypted only in memory for the execute that uses it. Never logged, never returned by the API.
// - Visitor tokens are random 32-byte values; only their SHA-256 is stored.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

export class SecretBox {
  private readonly key: Buffer;

  constructor(hexKey: string) {
    const k = Buffer.from(hexKey.trim().replace(/^0x/, ""), "hex");
    if (k.length !== 32) throw new Error("sandbox session secret must be 32 bytes of hex");
    this.key = k;
  }

  seal(plaintext: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  }

  open(sealed: string): string {
    const [v, iv, tag, ct] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || !ct) throw new Error("sealed value has the wrong format");
    const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
  }
}

export function newVisitorToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tokenMatches(token: string | undefined, storedHash: string): boolean {
  if (!token) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
