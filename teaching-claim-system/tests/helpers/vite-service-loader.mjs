// Loader สำหรับ node --test เพื่อทดสอบ service ฝั่งหน้าเว็บ (api.js, evidence.js)
// รองรับ import แบบไม่ใส่ .js, แทน import.meta.env, และจำลอง ./auth
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const MOCK_AUTH_URL = "mock://auth";

export async function resolve(specifier, context, next) {
  if (
    (specifier === "./auth" || specifier === "./auth.js") &&
    context.parentURL?.includes("/src/services/")
  ) {
    return { url: MOCK_AUTH_URL, shortCircuit: true };
  }

  try {
    return await next(specifier, context);
  } catch (error) {
    if (
      error?.code === "ERR_MODULE_NOT_FOUND" &&
      specifier.startsWith(".") &&
      !/\.[cm]?js$/.test(specifier)
    ) {
      return next(`${specifier}.js`, context);
    }
    throw error;
  }
}

export async function load(url, context, next) {
  if (url === MOCK_AUTH_URL) {
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export async function getIdToken() {
          if (globalThis.__mockAuthError) throw globalThis.__mockAuthError;
          return globalThis.__mockAuthToken ?? "mock-jwt-token";
        }
      `,
    };
  }

  if (url.startsWith("file:") && url.includes("/src/")) {
    const source = await readFile(fileURLToPath(url), "utf8");
    const patched = source.replaceAll(
      "import.meta.env",
      "globalThis.__mockViteEnv",
    );
    return {
      format: "module",
      shortCircuit: true,
      source: patched,
    };
  }

  return next(url, context);
}
