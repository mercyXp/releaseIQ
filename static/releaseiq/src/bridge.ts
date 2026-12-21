// Loads @forge/bridge lazily. Outside Forge (local preview) importing the bridge throws,
// so callers get null and fall back to the preview harness.
type Bridge = typeof import("@forge/bridge");
let cached: Promise<Bridge | null> | null = null;

export function loadBridge(): Promise<Bridge | null> {
  if (!cached) {
    cached = import("@forge/bridge")
      .then((m) => m)
      .catch(() => null);
  }
  return cached;
}
