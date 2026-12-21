// Forge KVS helpers. Storage failures never break analysis; they only disable history/duplicate records.
import { kvs } from "@forge/kvs";

export async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    return (await kvs.get<T>(key)) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function kvSet(key: string, value: unknown): Promise<boolean> {
  try {
    await kvs.set(key, value as never);
    return true;
  } catch {
    return false;
  }
}

export function safeKey(...parts: (string | null | undefined)[]): string {
  return parts.map((p) => (p ?? "none").replace(/[^a-zA-Z0-9:._-]/g, "_")).join(".").slice(0, 480);
}
