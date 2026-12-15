import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import {
  hasPermission,
  requireUserContext,
  requirePermission,
  respondError,
  type UserContext,
} from '@/lib/api-helpers';
import {
  dpBuildFilterOptions,
  dpDefaultGudangId,
  dpGudangName,
  dpSummarize,
  dpValidateDelivery,
  generateDemoDeliveries,
  parseDeliveryExcelBuffer,
  parseDeliveryRawText,
  parseGudangInput,
  type DeliveryRow,
  type DeliveryStatus,
  type ValidatedDeliveryInput,
} from '@/lib/delivery-performance';
import { getGudangPrefix } from '@/lib/gudang';

export const dynamic = 'force-dynamic';

function buildDeliveryScopeWhere(ctx: UserContext, requestedGudangId: number | null) {
  if (ctx.isAdmin || ctx.roleScope === 'global') {
    return requestedGudangId ? { gudangId: requestedGudangId } : {};
  }
  if (ctx.roleScope === 'merger' && ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0) {
    if (requestedGudangId && ctx.mergerGudangIds.includes(requestedGudangId)) {
      return { gudangId: requestedGudangId };
    }
    return { gudangId: { in: ctx.mergerGudangIds } };
  }
  if (ctx.gudangId !== null) {
    return { gudangId: ctx.gudangId };
  }
  return { gudangId: -1 };
}

async function ensureGudangsExist(gudangIds: number[]) {
  const unique = Array.from(new Set(gudangIds.filter((id) => id >= 1 && id <= 14)));
  if (unique.length === 0) return;
  const existing = await prisma.gudang.findMany({
    where: { gudangId: { in: unique } },
    select: { gudangId: true },
  });
  const existingSet = new Set(existing.map((g) => g.gudangId));
  for (const id of unique) {
    if (!existingSet.has(id)) {
      await prisma.gudang.upsert({
        where: { gudangId: id },
        update: {},
        create: {
          gudangId: id,
          name: dpGudangName(id),
          prefix: getGudangPrefix(id) || `5${String.fromCharCode(64 + id)}`,
          active: true,
        },
      });
    }
  }
}

function toDbDeliveryRecords(rows: ValidatedDeliveryInput[], createdBy: string) {
  return rows.map((r) => ({
    date: r.date,
    bulan: r.bulan,
    tahun: r.tahun,
    week: r.week,
    nomerDo: r.nomerDo,
    customer: r.customer,
    gudangId: r.gudangId,
    gudangName: r.gudang,
    plan: r.plan,
    aktual: r.aktual,
    gap: r.gap,
    achievement: r.achievement,
    status: r.status,
    createdBy,
  }));
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permCheck = requirePermission(ctx, 'delivery-performance');
  if (permCheck) return permCheck;

  try {
    const { searchParams } = new URL(req.url);
    const gudangParam = searchParams.get('gudangId');
    const parsedGudang = gudangParam ? parseInt(gudangParam, 10) : null;
    const requestedGudangId =
      parsedGudang && Number.isInteger(parsedGudang) && parsedGudang >= 1 && parsedGudang <= 14
        ? parsedGudang
        : null;

    const where = buildDeliveryScopeWhere(ctx, requestedGudangId);

    const dbRows = await prisma.deliveryRecord.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });

    const rows: DeliveryRow[] = dbRows.map((r) => ({
      id: r.id,
      date: r.date,
      bulan: r.bulan,
      tahun: r.tahun,
      week: r.week,
      nomerDo: r.nomerDo,
      customer: r.customer,
      gudangId: r.gudangId,
      gudang: r.gudangName,
      plan: r.plan,
      aktual: r.aktual,
      gap: r.gap,
      achievement: r.achievement,
      status: r.status as DeliveryStatus,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }));

    return NextResponse.json({
      rows,
      summary: dpSummarize(rows),
      filterOptions: dpBuildFilterOptions(rows),
      canManage: hasPermission(ctx, 'delivery-performance:edit'),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return respondError(err);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permCheck =
    requirePermission(ctx, 'delivery-performance') ??
    requirePermission(
      ctx,
      'delivery-performance:edit',
      'Hanya Admin atau role dengan izin Import & Hapus Delivery Performance yang dapat menambah data.'
    );
  if (permCheck) return permCheck;

  try {
    const contentType = req.headers.get('content-type') || '';

    // 1) Multipart Excel/CSV file import
    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      const fallbackRaw = formData.get('defaultGudangId') as string | null;
      const fallbackGudangId = parseGudangInput(fallbackRaw) ?? dpDefaultGudangId();

      if (!file) {
        return NextResponse.json({ error: 'File Excel/CSV wajib dipilih.' }, { status: 400 });
      }

      const bytes = await file.arrayBuffer();
      const lowerName = file.name.toLowerCase();
      const parsed =
        lowerName.endsWith('.csv') || lowerName.endsWith('.txt') || lowerName.endsWith('.tsv')
          ? parseDeliveryRawText(Buffer.from(bytes).toString('utf-8'), fallbackGudangId)
          : parseDeliveryExcelBuffer(bytes, fallbackGudangId);

      if (parsed.validRows.length === 0) {
        return NextResponse.json(
          {
            error:
              parsed.errors[0]?.message ||
              'Tidak ada baris valid yang dapat diimpor dari file.',
            rowErrors: parsed.errors.slice(0, 20),
          },
          { status: 422 }
        );
      }

      await ensureGudangsExist(parsed.validRows.map((r) => r.gudangId));

      await prisma.deliveryRecord.createMany({
        data: toDbDeliveryRecords(parsed.validRows, ctx.username || ctx.userId),
      });

      return NextResponse.json({
        imported: parsed.validRows.length,
        skippedCount: parsed.errors.length,
        rowErrors: parsed.errors.slice(0, 20),
      });
    }

    // 2) JSON payloads: single add, rawText/rows import, or demo seed
    const body = await req.json();
    const mode = body?.mode || 'single';

    if (mode === 'seed-demo') {
      const existingCount = await prisma.deliveryRecord.count();
      if (existingCount > 0) {
        return NextResponse.json(
          { error: 'Database Delivery Performance sudah berisi data.' },
          { status: 409 }
        );
      }
      const targetGudangs =
        Array.isArray(body?.gudangIds) && body.gudangIds.length > 0
          ? body.gudangIds.map((g: unknown) => parseGudangInput(g)).filter((x: number | null): x is number => x !== null)
          : [13, 14];
      const demoRows = generateDemoDeliveries(targetGudangs);
      await ensureGudangsExist(demoRows.map((r) => r.gudangId));
      await prisma.deliveryRecord.createMany({
        data: toDbDeliveryRecords(demoRows, ctx.username || ctx.userId),
      });
      return NextResponse.json({ imported: demoRows.length });
    }

    if (mode === 'import-rows' || mode === 'import-text') {
      const fallbackGudangId = parseGudangInput(body?.defaultGudangId) ?? dpDefaultGudangId();
      let validRows: ValidatedDeliveryInput[] = [];
      let rowErrors: { rowNumber: number; message: string }[] = [];

      if (mode === 'import-text') {
        const parsed = parseDeliveryRawText(String(body?.rawText || ''), fallbackGudangId);
        validRows = parsed.validRows;
        rowErrors = parsed.errors;
      } else if (Array.isArray(body?.rows)) {
        body.rows.forEach((rawRow: Record<string, unknown>, idx: number) => {
          const v = dpValidateDelivery({
            date: rawRow.date,
            nomerDo: rawRow.nomerDo,
            customer: rawRow.customer,
            gudang: rawRow.gudang,
            gudangId: rawRow.gudangId ?? fallbackGudangId,
            plan: rawRow.plan,
            aktual: rawRow.aktual,
          });
          if (v.ok && v.value) validRows.push(v.value);
          else {
            rowErrors.push({
              rowNumber: idx + 1,
              message: Object.values(v.errors)[0] || 'Data baris tidak valid.',
            });
          }
        });
      }

      if (validRows.length === 0) {
        return NextResponse.json(
          {
            error: rowErrors[0]?.message || 'Tidak ada baris valid untuk diimpor.',
            rowErrors: rowErrors.slice(0, 20),
          },
          { status: 422 }
        );
      }

      await ensureGudangsExist(validRows.map((r) => r.gudangId));
      await prisma.deliveryRecord.createMany({
        data: toDbDeliveryRecords(validRows, ctx.username || ctx.userId),
      });

      return NextResponse.json({
        imported: validRows.length,
        skippedCount: rowErrors.length,
        rowErrors: rowErrors.slice(0, 20),
      });
    }

    // Default: single DO creation
    const validation = dpValidateDelivery({
      date: body?.date,
      nomerDo: body?.nomerDo,
      customer: body?.customer,
      gudang: body?.gudang,
      gudangId: body?.gudangId,
      plan: body?.plan,
      aktual: body?.aktual,
    });

    if (!validation.ok || !validation.value) {
      const firstError =
        Object.values(validation.errors)[0] || 'Input Delivery tidak valid.';
      return NextResponse.json(
        { error: firstError, errors: validation.errors },
        { status: 422 }
      );
    }

    const v = validation.value;
    await ensureGudangsExist([v.gudangId]);

    const created = await prisma.deliveryRecord.create({
      data: {
        date: v.date,
        bulan: v.bulan,
        tahun: v.tahun,
        week: v.week,
        nomerDo: v.nomerDo,
        customer: v.customer,
        gudangId: v.gudangId,
        gudangName: v.gudang,
        plan: v.plan,
        aktual: v.aktual,
        gap: v.gap,
        achievement: v.achievement,
        status: v.status,
        createdBy: ctx.username || ctx.userId,
      },
    });

    const row: DeliveryRow = {
      id: created.id,
      date: created.date,
      bulan: created.bulan,
      tahun: created.tahun,
      week: created.week,
      nomerDo: created.nomerDo,
      customer: created.customer,
      gudangId: created.gudangId,
      gudang: created.gudangName,
      plan: created.plan,
      aktual: created.aktual,
      gap: created.gap,
      achievement: created.achievement,
      status: created.status as DeliveryStatus,
      createdBy: created.createdBy,
      createdAt: created.createdAt.toISOString(),
    };

    return NextResponse.json({ row }, { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permCheck =
    requirePermission(ctx, 'delivery-performance') ??
    requirePermission(
      ctx,
      'delivery-performance:edit',
      'Hanya Admin atau role dengan izin Import & Hapus Delivery Performance yang dapat menghapus data.'
    );
  if (permCheck) return permCheck;

  try {
    const body = await req.json().catch(() => ({}));
    const rawIds: unknown[] = Array.isArray(body?.ids)
      ? body.ids
      : body?.id
        ? [body.id]
        : [];
    const ids = rawIds
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean);

    if (ids.length === 0) {
      return NextResponse.json(
        { error: 'Minimal 1 ID data DO harus dipilih.' },
        { status: 400 }
      );
    }

    const res = await prisma.deliveryRecord.deleteMany({
      where: { id: { in: ids } },
    });

    return NextResponse.json({ deleted: res.count });
  } catch (err) {
    return respondError(err);
  }
}
