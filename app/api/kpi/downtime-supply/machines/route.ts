import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  ensureDefaultMachineMaster,
  syncDowntimeSupplyToAssessmentTx,
} from '@/lib/kpi-downtime-supply-server';
import { KPI_TX_OPTIONS, listAllKpiModuleLinksForYearsTx } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const machines = await ensureDefaultMachineMaster();
    return NextResponse.json({ machines });
  } catch (err) {
    return respondError(err);
  }
}

async function upsertMachineAndSyncRecords(
  machineCodeRaw: string,
  areaRaw: string,
  gudangIdRaw: number
) {
  const machineCode = machineCodeRaw.trim().toUpperCase();
  const area = areaRaw.trim();
  const gudangId = Math.trunc(gudangIdRaw);

  if (!machineCode) throw new ApiError(400, 'Kode Mesin wajib diisi');
  if (!area) throw new ApiError(400, 'Area wajib diisi');
  if (!Number.isInteger(gudangId) || gudangId < 1 || gudangId > 14) {
    throw new ApiError(400, 'Gudang harus di antara 1 sampai 14');
  }

  return prisma.$transaction(
    async (tx) => {
      const machine = await tx.kpiMachineMaster.upsert({
        where: { machineCode },
        update: { area, gudangId },
        create: { machineCode, area, gudangId },
      });

      // Update historical records matching this machineCode so breakdowns stay consistent
      const affectedYearsRows = await tx.kpiDowntimeSupplyRecord.findMany({
        where: { machineCode },
        select: { year: true },
        distinct: ['year'],
      });

      await tx.kpiDowntimeSupplyRecord.updateMany({
        where: { machineCode },
        data: { area, gudangId },
      });

      if (affectedYearsRows.length > 0) {
        const affectedYears = affectedYearsRows.map((r) => r.year);
        const links = await listAllKpiModuleLinksForYearsTx(tx, {
          moduleKey: 'wip_supply',
          years: affectedYears,
        });
        for (const link of links) {
          await syncDowntimeSupplyToAssessmentTx(tx, {
            year: link.year,
            gudangId: link.gudangId,
            assessmentId: link.linkedAssessmentId,
            ownerUsername: link.owner,
          });
        }
      }

      return machine;
    },
    KPI_TX_OPTIONS
  );
}

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengelola Master Mesin Downtime'
  );
  if (permErr) return permErr;

  try {
    await ensureDefaultMachineMaster();
    const body = (await req.json()) as {
      machineCode?: string;
      area?: string;
      gudangId?: number;
    };
    const machine = await upsertMachineAndSyncRecords(
      body.machineCode ?? '',
      body.area ?? '',
      Number(body.gudangId)
    );
    return NextResponse.json({ ok: true, machine }, { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengelola Master Mesin Downtime'
  );
  if (permErr) return permErr;

  try {
    const body = (await req.json()) as {
      id?: string;
      machineCode?: string;
      area?: string;
      gudangId?: number;
    };
    if (!body.id && !body.machineCode) {
      throw new ApiError(400, 'ID atau Kode Mesin wajib diisi');
    }

    if (body.id) {
      const existing = await prisma.kpiMachineMaster.findUnique({ where: { id: body.id } });
      if (!existing) throw new ApiError(404, 'Master mesin tidak ditemukan');

      const nextCode = (body.machineCode ?? existing.machineCode).trim().toUpperCase();
      const nextArea = (body.area ?? existing.area).trim();
      const nextGudang = Number(body.gudangId ?? existing.gudangId);

      if (!nextCode || !nextArea || !Number.isInteger(nextGudang) || nextGudang < 1 || nextGudang > 14) {
        throw new ApiError(400, 'Data Kode Mesin, Area, dan Gudang (1-14) wajib valid');
      }

      const machine = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.kpiMachineMaster.update({
            where: { id: existing.id },
            data: { machineCode: nextCode, area: nextArea, gudangId: nextGudang },
          });
          await tx.kpiDowntimeSupplyRecord.updateMany({
            where: { machineCode: { in: [existing.machineCode, nextCode] } },
            data: { area: nextArea, gudangId: nextGudang },
          });
          const affectedYearsRows = await tx.kpiDowntimeSupplyRecord.findMany({
            where: { machineCode: { in: [existing.machineCode, nextCode] } },
            select: { year: true },
            distinct: ['year'],
          });
          if (affectedYearsRows.length > 0) {
            const links = await listAllKpiModuleLinksForYearsTx(tx, {
              moduleKey: 'wip_supply',
              years: affectedYearsRows.map((r) => r.year),
            });
            for (const link of links) {
              await syncDowntimeSupplyToAssessmentTx(tx, {
                year: link.year,
                gudangId: link.gudangId,
                assessmentId: link.linkedAssessmentId,
                ownerUsername: link.owner,
              });
            }
          }
          return updated;
        },
        KPI_TX_OPTIONS
      );
      return NextResponse.json({ ok: true, machine });
    }

    const machine = await upsertMachineAndSyncRecords(
      body.machineCode ?? '',
      body.area ?? '',
      Number(body.gudangId)
    );
    return NextResponse.json({ ok: true, machine });
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengelola Master Mesin Downtime'
  );
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) throw new ApiError(400, 'Parameter id wajib diisi');

    await prisma.kpiMachineMaster.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondError(err);
  }
}
