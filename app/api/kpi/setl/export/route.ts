import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { resolveKpiModuleQueryScope, resolveKpiOwnerFilter } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BATCH_SIZE = 5000;

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Cegah formula injection saat dibuka di Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  if (!ctx.isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: hanya Admin yang dapat mengekspor data transaksi SETL' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const statusParam = searchParams.get('status') || 'all';
    const search = (searchParams.get('search') || '').trim();

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const { effectiveOwner } = resolveKpiOwnerFilter(ctx, ownerParam, false);
    const owner = effectiveOwner ?? ctx.username;

    const where: Record<string, unknown> = {
      ...scope.gudangWhere,
      uploadedBy: owner,
    };
    if (Number.isFinite(yearParam) && yearParam >= 2020) {
      where.year = yearParam;
    }
    if (monthParam >= 1 && monthParam <= 12) {
      where.month = monthParam;
    }
    if (statusParam === 'valid') {
      where.isValid = true;
    } else if (statusParam === 'invalid') {
      where.isValid = false;
    }
    if (search) {
      where.OR = [
        { orderNo: { contains: search } },
        { sloc: { contains: search } },
        { workCentre: { contains: search } },
        { setlUser: { contains: search } },
        { mvt: { contains: search } },
      ];
    }

    const parts = [
      'SETL',
      Number.isFinite(yearParam) && yearParam >= 2020 ? String(yearParam) : 'all',
      scope.effectiveGudangId > 0 ? `G${scope.effectiveGudangId}` : 'semua-gudang',
      monthParam >= 1 && monthParam <= 12 ? `bln-${String(monthParam).padStart(2, '0')}` : 'semua-bulan',
      statusParam === 'valid' || statusParam === 'invalid' ? statusParam : 'semua-status',
    ];
    const fileName = `${parts.join('_')}.csv`;

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          controller.enqueue(
            encoder.encode(
              '\uFEFFPost.Date,Work Centre,Mvt,SLOC,Gudang,Order,SETL,Status,File Sumber,Uploaded By\r\n'
            )
          );

          let lastId: string | undefined;
          while (true) {
            const batch = await prisma.kpiSetlRecord.findMany({
              where,
              orderBy: { id: 'asc' },
              take: BATCH_SIZE,
              ...(lastId ? { cursor: { id: lastId }, skip: 1 } : {}),
              select: {
                id: true,
                postDate: true,
                workCentre: true,
                mvt: true,
                sloc: true,
                gudangId: true,
                orderNo: true,
                setlUser: true,
                isValid: true,
                sourceFileName: true,
                uploadedBy: true,
              },
            });

            if (batch.length === 0) break;

            const lines = batch.map((r) =>
              [
                csvCell(r.postDate),
                csvCell(r.workCentre),
                csvCell(r.mvt),
                csvCell(r.sloc),
                csvCell(r.gudangId ? `G${r.gudangId}` : ''),
                csvCell(r.orderNo),
                csvCell(r.setlUser),
                csvCell(r.isValid ? 'Valid' : 'Kosong'),
                csvCell(r.sourceFileName),
                csvCell(r.uploadedBy),
              ].join(',')
            );
            controller.enqueue(encoder.encode(`${lines.join('\r\n')}\r\n`));

            if (batch.length < BATCH_SIZE) break;
            lastId = batch[batch.length - 1].id;
          }

          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return respondError(err);
  }
}
