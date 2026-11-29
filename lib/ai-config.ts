import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, type LanguageModel } from "ai";
import { prisma } from "./db";
import {
  AI_PROVIDER_DEFAULTS,
  type AiHealthStatus,
  type AiHealthStatusCode,
  type AiProviderId,
  type PublicAiSettings,
} from "./ai-types";

export {
  AI_PROVIDER_DEFAULTS,
  type AiHealthStatus,
  type AiHealthStatusCode,
  type AiProviderId,
  type PublicAiSettings,
};

export interface StoredAiConfig {
  provider: AiProviderId;
  model: string;
  baseUrl: string;
  apiKey: string; // Stored server-side only; never returned raw to client
  enabled: boolean;
}

const AI_CONFIG_KEY = "ai_config";
const AI_HEALTH_KEY = "ai_health_status";

export function isValidProvider(val: unknown): val is AiProviderId {
  return val === "groq" || val === "google" || val === "openai" || val === "custom";
}

export function normalizeBaseUrl(provider: AiProviderId, baseUrl?: string | null): string {
  const trimmed = (baseUrl || "").trim();
  if (!trimmed) return AI_PROVIDER_DEFAULTS[provider].baseUrl;
  return trimmed.replace(/\/+$/, "");
}

export function validateCustomBaseUrl(url: string): string | null {
  if (!url) return "Base URL wajib diisi untuk Custom Endpoint";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Base URL harus diawali http:// atau https://";
    }
    return null;
  } catch {
    return "Format Base URL tidak valid";
  }
}

export function maskApiKey(key?: string | null): string | null {
  const k = (key || "").trim();
  if (!k) return null;
  if (k.length <= 8) return `${k.slice(0, 2)}••••`;
  const prefix = k.slice(0, 4);
  const suffix = k.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

export function getEnvApiKey(provider: AiProviderId): string {
  if (provider === "groq") return (process.env.GROQ_API_KEY || "").trim();
  if (provider === "google") {
    return (
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      ""
    ).trim();
  }
  if (provider === "openai") return (process.env.OPENAI_API_KEY || "").trim();
  return "";
}

/**
 * Read a row from SystemSetting, falling back to parameterized raw SQL when
 * an already-running Next.js dev server holds a pre-generate PrismaClient in require.cache.
 */
async function readSystemSetting(key: string): Promise<string | null> {
  const delegate = (prisma as unknown as { systemSetting?: typeof prisma.systemSetting }).systemSetting;
  if (delegate) {
    const row = await delegate.findUnique({ where: { key } });
    return row?.value ?? null;
  }
  const rows = await prisma.$queryRaw<{ value: string }[]>`
    SELECT "value" FROM "SystemSetting" WHERE "key" = ${key} LIMIT 1
  `;
  return rows[0]?.value ?? null;
}

/**
 * Upsert a row in SystemSetting with the same stale-client fallback.
 */
async function writeSystemSetting(key: string, value: string): Promise<void> {
  const delegate = (prisma as unknown as { systemSetting?: typeof prisma.systemSetting }).systemSetting;
  if (delegate) {
    await delegate.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
    return;
  }
  const now = new Date();
  const updated = await prisma.$executeRaw`
    UPDATE "SystemSetting" SET "value" = ${value}, "updatedAt" = ${now} WHERE "key" = ${key}
  `;
  if (updated === 0) {
    await prisma.$executeRaw`
      INSERT INTO "SystemSetting" ("key", "value", "updatedAt") VALUES (${key}, ${value}, ${now})
    `;
  }
}

export async function loadStoredAiConfig(): Promise<StoredAiConfig> {
  try {
    const rawValue = await readSystemSetting(AI_CONFIG_KEY);
    if (rawValue) {
      const parsed = JSON.parse(rawValue) as Partial<StoredAiConfig>;
      const provider: AiProviderId = isValidProvider(parsed.provider) ? parsed.provider : "groq";
      const model = (parsed.model || "").trim() || AI_PROVIDER_DEFAULTS[provider].defaultModel;
      const baseUrl = normalizeBaseUrl(provider, parsed.baseUrl);
      return {
        provider,
        model,
        baseUrl,
        apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "",
        enabled: parsed.enabled !== false,
      };
    }
  } catch {
    // fallback to defaults cleanly
  }

  return {
    provider: "groq",
    model: AI_PROVIDER_DEFAULTS.groq.defaultModel,
    baseUrl: AI_PROVIDER_DEFAULTS.groq.baseUrl,
    apiKey: "",
    enabled: true,
  };
}

export async function loadAiHealthStatus(): Promise<AiHealthStatus | null> {
  try {
    const rawValue = await readSystemSetting(AI_HEALTH_KEY);
    if (!rawValue) return null;
    return JSON.parse(rawValue) as AiHealthStatus;
  } catch {
    return null;
  }
}

export async function saveAiHealthStatus(status: AiHealthStatus): Promise<void> {
  try {
    await writeSystemSetting(AI_HEALTH_KEY, JSON.stringify(status));
  } catch (err) {
    console.error("[ai-config] Failed to save health status:", err);
  }
}

export async function saveStoredAiConfig(next: StoredAiConfig): Promise<void> {
  await writeSystemSetting(AI_CONFIG_KEY, JSON.stringify(next));
}

export interface EffectiveAiConfig {
  provider: AiProviderId;
  model: string;
  baseUrl: string;
  apiKey: string;
  keySource: "custom" | "env" | "none";
  enabled: boolean;
}

export function resolveEffectiveAiConfig(stored: StoredAiConfig): EffectiveAiConfig {
  const customKey = stored.apiKey.trim();
  const envKey = getEnvApiKey(stored.provider);
  const apiKey = customKey || envKey;
  const keySource: "custom" | "env" | "none" = customKey ? "custom" : envKey ? "env" : "none";

  return {
    provider: stored.provider,
    model: stored.model || AI_PROVIDER_DEFAULTS[stored.provider].defaultModel,
    baseUrl: normalizeBaseUrl(stored.provider, stored.baseUrl),
    apiKey,
    keySource,
    enabled: stored.enabled,
  };
}

export async function getEffectiveAiConfig(): Promise<EffectiveAiConfig> {
  const stored = await loadStoredAiConfig();
  return resolveEffectiveAiConfig(stored);
}

export async function getPublicAiSettings(): Promise<PublicAiSettings> {
  const [stored, lastCheck] = await Promise.all([
    loadStoredAiConfig(),
    loadAiHealthStatus(),
  ]);
  const effective = resolveEffectiveAiConfig(stored);
  const hasCustomKey = Boolean(stored.apiKey.trim());
  const hasEnvKey = Boolean(getEnvApiKey(stored.provider));

  return {
    provider: effective.provider,
    model: effective.model,
    baseUrl: effective.baseUrl,
    enabled: effective.enabled,
    hasCustomKey,
    hasEnvKey,
    keySource: effective.keySource,
    maskedKey: maskApiKey(effective.apiKey),
    lastCheck,
  };
}

export function createAiLanguageModel(config: EffectiveAiConfig): LanguageModel {
  if (config.provider === "google") {
    const googleProvider = createGoogleGenerativeAI({ apiKey: config.apiKey });
    return googleProvider(config.model);
  }

  const openaiCompatible = createOpenAI({
    baseURL: config.baseUrl || AI_PROVIDER_DEFAULTS[config.provider].baseUrl,
    apiKey: config.apiKey || "no-key",
  });
  return openaiCompatible.chat(config.model);
}

/** Map SDK/HTTP errors from AI providers into clear status + Indonesian explanation. */
export function classifyAiError(err: unknown): {
  status: AiHealthStatusCode;
  statusCode?: number;
  message: string;
} {
  const anyErr = err as {
    name?: string;
    message?: string;
    statusCode?: number;
    status?: number;
    cause?: { code?: string; message?: string };
    data?: { error?: { message?: string; code?: string } };
  };

  const statusCode = anyErr?.statusCode ?? anyErr?.status;
  const rawMsg =
    anyErr?.data?.error?.message ||
    anyErr?.message ||
    anyErr?.cause?.message ||
    "Error tidak diketahui";
  const lower = rawMsg.toLowerCase();
  const causeCode = anyErr?.cause?.code || "";

  if (
    anyErr?.name === "TimeoutError" ||
    anyErr?.name === "AbortError" ||
    lower.includes("timeout") ||
    lower.includes("aborted")
  ) {
    return {
      status: "timeout",
      statusCode,
      message: "Koneksi ke server AI timeout (>12 detik). Kemungkinan server lambat atau jaringan terputus.",
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes("invalid api key") ||
    lower.includes("incorrect api key") ||
    lower.includes("unauthorized") ||
    lower.includes("permission denied") ||
    lower.includes("api_key_invalid")
  ) {
    return {
      status: "auth_error",
      statusCode: statusCode ?? 401,
      message: `API Key ditolak provider (${statusCode ?? 401}): ${rawMsg}`,
    };
  }

  if (
    statusCode === 429 ||
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("insufficient_quota") ||
    lower.includes("resource_exhausted")
  ) {
    return {
      status: "rate_limit",
      statusCode: statusCode ?? 429,
      message: `Limit / kuota API terlampaui (429): ${rawMsg}`,
    };
  }

  if (
    statusCode === 404 ||
    lower.includes("model") && (lower.includes("not found") || lower.includes("does not exist") || lower.includes("decommissioned") || lower.includes("not supported"))
  ) {
    return {
      status: "model_error",
      statusCode: statusCode ?? 404,
      message: `Model tidak ditemukan atau tidak aktif: ${rawMsg}`,
    };
  }

  if (
    (statusCode !== undefined && statusCode >= 500) ||
    causeCode === "ECONNREFUSED" ||
    causeCode === "ENOTFOUND" ||
    causeCode === "ECONNRESET" ||
    lower.includes("fetch failed") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound")
  ) {
    return {
      status: "down",
      statusCode,
      message: `Server API AI mati atau tidak dapat dihubungi${statusCode ? ` (${statusCode})` : ""}: ${rawMsg}`,
    };
  }

  return {
    status: "down",
    statusCode,
    message: rawMsg,
  };
}

/**
 * Execute a real lightweight inference ping against the AI API to verify
 * reachability, API key validity, quota, and model availability.
 */
export async function testAiConnection(
  override?: Partial<StoredAiConfig> & { clearApiKey?: boolean }
): Promise<AiHealthStatus> {
  const saved = await loadStoredAiConfig();
  const provider: AiProviderId =
    override?.provider && isValidProvider(override.provider)
      ? override.provider
      : saved.provider;

  const candidateStored: StoredAiConfig = {
    provider,
    model: (override?.model ?? saved.model).trim() || AI_PROVIDER_DEFAULTS[provider].defaultModel,
    baseUrl: normalizeBaseUrl(provider, override?.baseUrl ?? saved.baseUrl),
    apiKey: override?.clearApiKey
      ? ""
      : override?.apiKey?.trim()
      ? override.apiKey.trim()
      : provider === saved.provider
      ? saved.apiKey
      : "",
    enabled: override?.enabled ?? saved.enabled,
  };

  const effective = resolveEffectiveAiConfig(candidateStored);
  const checkedAt = new Date().toISOString();

  if (!effective.enabled) {
    const result: AiHealthStatus = {
      ok: false,
      status: "disabled",
      latencyMs: null,
      checkedAt,
      source: "manual",
      provider: effective.provider,
      model: effective.model,
      message: "Asisten AI sedang dinonaktifkan oleh Admin.",
    };
    await saveAiHealthStatus(result);
    return result;
  }

  if (!effective.model) {
    const result: AiHealthStatus = {
      ok: false,
      status: "model_error",
      latencyMs: null,
      checkedAt,
      source: "manual",
      provider: effective.provider,
      model: effective.model,
      message: "Nama Model belum diisi.",
    };
    await saveAiHealthStatus(result);
    return result;
  }

  if (effective.provider === "custom") {
    const urlErr = validateCustomBaseUrl(effective.baseUrl);
    if (urlErr) {
      const result: AiHealthStatus = {
        ok: false,
        status: "down",
        latencyMs: null,
        checkedAt,
        source: "manual",
        provider: effective.provider,
        model: effective.model,
        message: urlErr,
      };
      await saveAiHealthStatus(result);
      return result;
    }
  }

  // Local custom endpoints (e.g. Ollama) might not need an API key, but cloud providers do
  if (effective.provider !== "custom" && !effective.apiKey) {
    const envHint = AI_PROVIDER_DEFAULTS[effective.provider].envVarHint;
    const result: AiHealthStatus = {
      ok: false,
      status: "missing_key",
      latencyMs: null,
      checkedAt,
      source: "manual",
      provider: effective.provider,
      model: effective.model,
      message: `API Key kosong. Isi API Key di form ini atau set ${envHint} di environment server.`,
    };
    await saveAiHealthStatus(result);
    return result;
  }

  const startMs = Date.now();
  try {
    const model = createAiLanguageModel(effective);
    await generateText({
      model,
      prompt: "Reply with OK.",
      maxOutputTokens: 8,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(12_000),
    });
    const latencyMs = Date.now() - startMs;
    const result: AiHealthStatus = {
      ok: true,
      status: "online",
      statusCode: 200,
      latencyMs,
      checkedAt,
      source: "manual",
      provider: effective.provider,
      model: effective.model,
      message: `API AI aktif dan merespons normal dalam ${latencyMs} ms.`,
    };
    await saveAiHealthStatus(result);
    return result;
  } catch (err) {
    const latencyMs = Date.now() - startMs;
    const classified = classifyAiError(err);
    const result: AiHealthStatus = {
      ok: false,
      status: classified.status,
      statusCode: classified.statusCode,
      latencyMs,
      checkedAt,
      source: "manual",
      provider: effective.provider,
      model: effective.model,
      message: classified.message,
    };
    await saveAiHealthStatus(result);
    return result;
  }
}

/** Update health snapshot passively whenever /api/chat runs. */
export async function recordPassiveAiHealth(
  outcome:
    | { ok: true; latencyMs: number; provider: AiProviderId; model: string }
    | { ok: false; latencyMs: number; provider: AiProviderId; model: string; err: unknown }
): Promise<void> {
  const checkedAt = new Date().toISOString();
  if (outcome.ok) {
    await saveAiHealthStatus({
      ok: true,
      status: "online",
      statusCode: 200,
      latencyMs: outcome.latencyMs,
      checkedAt,
      source: "chat",
      provider: outcome.provider,
      model: outcome.model,
      message: `Chat Eko AI berhasil merespons (${outcome.latencyMs} ms).`,
    });
    return;
  }

  const classified = classifyAiError(outcome.err);
  await saveAiHealthStatus({
    ok: false,
    status: classified.status,
    statusCode: classified.statusCode,
    latencyMs: outcome.latencyMs,
    checkedAt,
    source: "chat",
    provider: outcome.provider,
    model: outcome.model,
    message: classified.message,
  });
}
