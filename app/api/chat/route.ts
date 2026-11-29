import { NextResponse } from 'next/server';
import { generateText } from 'ai';
import { requireUserContext } from '@/lib/api-helpers';
import {
  createAiLanguageModel,
  getEffectiveAiConfig,
  recordPassiveAiHealth,
} from '@/lib/ai-config';
import { buildWarehouseAiContext } from '@/lib/ai-warehouse-context';

export async function POST(req: Request) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const config = await getEffectiveAiConfig();
  const startMs = Date.now();

  try {
    if (!config.enabled) {
      return new Response(
        JSON.stringify({
          error: 'Asisten Eko AI sedang dinonaktifkan sementara oleh Admin.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (config.provider !== 'custom' && !config.apiKey) {
      await recordPassiveAiHealth({
        ok: false,
        latencyMs: Date.now() - startMs,
        provider: config.provider,
        model: config.model,
        err: new Error('API Key AI belum dikonfigurasi oleh Admin.'),
      });
      return new Response(
        JSON.stringify({
          error: 'API Key AI belum dikonfigurasi. Hubungi Admin di menu Pengaturan.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const cleanMessages = rawMessages
      .filter(
        (m: { role?: string; content?: unknown }) =>
          (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
      )
      .slice(-12)
      .map((m: { role: 'user' | 'assistant'; content: string }) => ({
        role: m.role,
        content: m.content,
      }));

    if (cleanMessages.length === 0) {
      return NextResponse.json({ error: 'Pesan tidak boleh kosong' }, { status: 400 });
    }

    let warehouseDataBlock = '';
    try {
      warehouseDataBlock = await buildWarehouseAiContext(ctx);
    } catch (ctxErr) {
      console.error('[Chat] Failed building warehouse context:', ctxErr);
      warehouseDataBlock = '[DATA GUDANG TERKINI]: Gagal memuat snapshot database sementara.';
    }

    const currentDate = new Date().toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const systemMessage =
      `Kamu adalah Eko AI, asisten analis data operasional Gudang SPINDO (PT Steel Pipe Industry of Indonesia Tbk).
Kamu SUDAH TERHUBUNG langsung dengan SPINDO Warehouse DB. Seluruh fakta dan angka nyata ada di bagian [DATA GUDANG TERKINI] di bawah.

Konteks Istilah Gudang SPINDO:
- Pipa NC = Pipa Non-Conforming (batch berakhiran C atau E dari QC/NCR).
- Fast Moving / Slow Moving = klasifikasi umur batch & status pergerakan stok.
- Movement Type SAP: 101 (GR Produksi Masuk), 261/262 (GI/Return Produksi), 311 (Transfer antar SLOC), 321/322 (Transfer Quality/Plant), 601 (Delivery Customer), 551 (Scrap).

Aturan Jawaban (WAJIB):
1. DILARANG berkata "saya/gue tidak punya akses database" atau "tidak bisa akses data real-time" — gunakan langsung angka dari [DATA GUDANG TERKINI].
2. Jika user menanyakan "hari ini" namun tanggal data terbaru di database bukan hari ini (misal data terbaru berasal dari upload kemarin), sebutkan tanggal aktual data tersebut secara jujur sebelum merangkum angkanya.
3. JANGAN pernah mengarang angka yang tidak tertulis di [DATA GUDANG TERKINI]. Jika data memang kosong atau tidak tersedia, katakan terus terang sesuai kondisi di database.
4. Jawab ringkas, terstruktur (pakai poin bullet "•" singkat bila perlu), dan SELALU akhiri dengan baris "Kesimpulan:" berisi 1-2 kalimat insight yang sesuai data (misalnya perbandingan Inbound vs Outbound, utilisasi gudang tertinggi, dominasi Fast/Slow, rasio Repair & Packing, atau anomali selisih Audit SLoc).
5. Gunakan bahasa Indonesia santai & jelas (lu/gue atau kamu/saya) yang mudah dibaca operator & manager gudang, dalam teks biasa tanpa simbol "**", tanpa heading "#", tanpa tabel markdown, atau kode program.

Waktu saat ini: ${currentDate} WIB

${warehouseDataBlock}`;

    const result = await generateText({
      model: createAiLanguageModel(config),
      system: systemMessage,
      messages: cleanMessages,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(25_000),
    });

    await recordPassiveAiHealth({
      ok: true,
      latencyMs: Date.now() - startMs,
      provider: config.provider,
      model: config.model,
    });

    return new Response(
      JSON.stringify({
        role: 'assistant',
        content: result.text,
        id: `asst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    console.error('[Chat] AI error:', errMsg);
    await recordPassiveAiHealth({
      ok: false,
      latencyMs: Date.now() - startMs,
      provider: config.provider,
      model: config.model,
      err: error,
    });
    return new Response(
      JSON.stringify({
        error: 'Model AI Eko sedang mengalami gangguan atau tidak dapat dijangkau. Admin dapat mengecek status API di menu Pengaturan.',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
