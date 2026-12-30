import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `${salt.toString("base64")}:${key.toString("base64")}`;
}

const DUMMY = `${Buffer.alloc(16).toString("base64")}:${Buffer.alloc(KEY_LENGTH).toString("base64")}`;

/** Always does the same amount of work, so timing does not reveal whether an account exists. */
export async function verifyPassword(password: string, stored: string | null | undefined) {
  const [salt, key] = (stored ?? DUMMY).split(":").map((part) => Buffer.from(part, "base64"));
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, key) && Boolean(stored);
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function temporaryPassword() {
  return Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}
