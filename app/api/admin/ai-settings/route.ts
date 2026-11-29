import { NextRequest, NextResponse } from "next/server";
import { requireUserContext, respondError } from "@/lib/api-helpers";
import {
  AI_PROVIDER_DEFAULTS,
  AiProviderId,
  getPublicAiSettings,
  isValidProvider,
  loadStoredAiConfig,
  normalizeBaseUrl,
  saveStoredAiConfig,
  testAiConnection,
  validateCustomBaseUrl,
} from "@/lib/ai-config";

export const dynamic = "force-dynamic";

async function requireAdmin() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.isAdmin) {
    return NextResponse.json(
      { error: "Forbidden: hanya Admin yang dapat mengakses pengaturan API AI" },
      { status: 403 }
    );
  }
  return null;
}

// GET /api/admin/ai-settings?live=true
export async function GET(req: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    const live = new URL(req.url).searchParams.get("live") === "true";
    if (live) {
      const health = await testAiConnection();
      const config = await getPublicAiSettings();
      return NextResponse.json({ config, health });
    }
    const config = await getPublicAiSettings();
    return NextResponse.json({ config, health: config.lastCheck });
  } catch (err) {
    return respondError(err);
  }
}

// PUT /api/admin/ai-settings — save configuration & run live health check
export async function PUT(req: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    const body = (await req.json()) as {
      provider?: string;
      model?: string;
      baseUrl?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      enabled?: boolean;
      testAfterSave?: boolean;
    };

    const existing = await loadStoredAiConfig();
    const provider: AiProviderId = isValidProvider(body.provider)
      ? body.provider
      : existing.provider;
    const model =
      (body.model ?? existing.model).trim() ||
      AI_PROVIDER_DEFAULTS[provider].defaultModel;
    const baseUrl = normalizeBaseUrl(
      provider,
      body.baseUrl !== undefined ? body.baseUrl : provider === existing.provider ? existing.baseUrl : ""
    );

    if (!model) {
      return NextResponse.json({ error: "Nama model AI tidak boleh kosong" }, { status: 400 });
    }

    if (provider === "custom") {
      const urlErr = validateCustomBaseUrl(baseUrl);
      if (urlErr) {
        return NextResponse.json({ error: urlErr }, { status: 400 });
      }
    }

    let apiKey = provider === existing.provider ? existing.apiKey : "";
    if (body.clearApiKey) {
      apiKey = "";
    } else if (typeof body.apiKey === "string" && body.apiKey.trim()) {
      apiKey = body.apiKey.trim();
    }

    const enabled = typeof body.enabled === "boolean" ? body.enabled : existing.enabled;

    await saveStoredAiConfig({
      provider,
      model,
      baseUrl,
      apiKey,
      enabled,
    });

    const health = body.testAfterSave === false ? null : await testAiConnection();
    const config = await getPublicAiSettings();

    return NextResponse.json({ ok: true, config, health });
  } catch (err) {
    return respondError(err);
  }
}

// POST /api/admin/ai-settings — test connection (saved or preview form input)
export async function POST(req: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    let body: {
      provider?: string;
      model?: string;
      baseUrl?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      enabled?: boolean;
    } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const health = await testAiConnection({
      provider: isValidProvider(body.provider) ? body.provider : undefined,
      model: body.model,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey,
      clearApiKey: body.clearApiKey,
      enabled: body.enabled,
    });
    const config = await getPublicAiSettings();

    return NextResponse.json({ health, config });
  } catch (err) {
    return respondError(err);
  }
}
