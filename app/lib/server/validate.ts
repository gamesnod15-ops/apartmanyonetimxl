import { AppError } from "./db";

export type Input = Record<string, unknown>;

export function asInput(value: unknown): Input {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("Geçersiz istek.");
  }
  return value as Input;
}

export function text(input: Input, key: string, label: string, min = 0, max = 200) {
  const raw = input[key] ?? "";
  if (typeof raw !== "string") throw new AppError(`${label} geçersiz.`);
  const value = raw.trim();
  if (value.length < min) {
    throw new AppError(min === 1 ? `${label} zorunlu.` : `${label} en az ${min} karakter olmalı.`);
  }
  if (value.length > max) throw new AppError(`${label} en fazla ${max} karakter olabilir.`);
  return value;
}

export function optional(input: Input, key: string, label: string, max = 200) {
  return text(input, key, label, 0, max) || null;
}

export function integer(input: Input, key: string, label: string, min: number, max: number) {
  const value = input[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError(`${label} ${min} ile ${max} arasında olmalı.`);
  }
  return value;
}

export function oneOf<T extends string>(input: Input, key: string, label: string, options: readonly T[]) {
  const value = input[key];
  if (!options.includes(value as T)) throw new AppError(`${label} geçersiz.`);
  return value as T;
}

export function date(input: Input, key: string, label: string) {
  const value = input[key];
  const parsed = typeof value === "string" ? new Date(value) : new Date(NaN);
  if (Number.isNaN(parsed.getTime())) throw new AppError(`${label} geçersiz.`);
  return parsed;
}

export function textList(input: Input, key: string, label: string, min: number, maxItems = 30) {
  const value = input[key];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length > 300)) {
    throw new AppError(`${label} geçersiz.`);
  }
  const items = (value as string[]).map((item) => item.trim()).filter(Boolean);
  if (items.length < min || items.length > maxItems) throw new AppError(`${label} en az ${min} adet olmalı.`);
  return items;
}

export function email(input: Input) {
  const value = text(input, "email", "E-posta", 1, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AppError("Geçerli bir e-posta adresi girin.");
  return value;
}

export function emailKey(value: string) {
  return value.trim().toLowerCase();
}

export function password(input: Input, key = "password") {
  const value = input[key];
  if (typeof value !== "string" || value.length < 8) throw new AppError("Şifre en az 8 karakter olmalı.");
  if (value.length > 200) throw new AppError("Şifre en fazla 200 karakter olabilir.");
  return value;
}

export function apartmentKey(input: Input) {
  const block = text(input, "block", "Blok", 1, 10).toLocaleUpperCase("tr-TR");
  const no = text(input, "no", "Daire numarası", 1, 10);
  return { block, no, id: `${block}-${no}` };
}
