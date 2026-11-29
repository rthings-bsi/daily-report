export type AiProviderId = "groq" | "google" | "openai" | "custom";

export type AiHealthStatusCode =
  | "online"
  | "auth_error"
  | "rate_limit"
  | "model_error"
  | "down"
  | "timeout"
  | "missing_key"
  | "disabled"
  | "unknown";

export interface AiHealthStatus {
  ok: boolean;
  status: AiHealthStatusCode;
  statusCode?: number;
  latencyMs: number | null;
  checkedAt: string;
  source: "manual" | "chat";
  provider: AiProviderId;
  model: string;
  message: string;
}

export interface PublicAiSettings {
  provider: AiProviderId;
  model: string;
  baseUrl: string;
  enabled: boolean;
  hasCustomKey: boolean;
  hasEnvKey: boolean;
  keySource: "custom" | "env" | "none";
  maskedKey: string | null;
  lastCheck: AiHealthStatus | null;
}

export const AI_PROVIDER_DEFAULTS: Record<
  AiProviderId,
  {
    label: string;
    baseUrl: string;
    defaultModel: string;
    models: string[];
    envVarHint: string;
  }
> = {
  groq: {
    label: "Groq Cloud",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    models: [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
      "llama-3.3-70b-versatile",
      "groq/compound",
    ],
    envVarHint: "GROQ_API_KEY",
  },
  google: {
    label: "Google Gemini",
    baseUrl: "",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    envVarHint: "GOOGLE_GENERATIVE_AI_API_KEY / GEMINI_API_KEY",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o"],
    envVarHint: "OPENAI_API_KEY",
  },
  custom: {
    label: "Custom OpenAI-Compatible",
    baseUrl: "",
    defaultModel: "",
    models: [],
    envVarHint: "Custom API Key",
  },
};
