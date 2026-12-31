import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  listOfficialKpiDataManagerUsernames,
  resolveKpiWriteGudangId,
} from '@/lib/kpi-server';
import { resolveComplaintApprovalScope } from '@/lib/kpi-complaint-approvers-server';
import {
  canApproveComplaintForScope,
  isValidComplaintModule,
  type KpiComplaintCounts,
  type KpiComplaintModuleId,
  type KpiComplaintStatus,
  type KpiDataComplaintDTO,
} from '@/lib/kpi-complaints';

export const dynamic = 'force-dynamic';

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function serializeComplaint(row: {
  id: string;
  module: string;
  year: number;
  month: number | null;
  gudangId: number | null;
  targetOwner: string | null;
  recordId: string;
  recordRef: string;
  fieldName: string;
  currentValue: string;
  proposedValue: string;
  reason: string;
  status: string;
  createdBy: string;
  createdByRole: string;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string;
  createdAt: Date;
  updatedAt: Date;
}): KpiDataComplaintDTO {
  const safeStatus: KpiComplaintStatus =
    row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending';
  return {
    id: row.id,
    module: row.module as KpiComplaintModuleId,
    year: row.year,
    month: row.month,
    gudangId: row.gudangId,
    targetOwner: row.targetOwner,
    recordId: row.recordId,
    recordRef: row.recordRef,
    fieldName: row.fieldName,
    currentValue: row.currentValue,
    proposedValue: row.proposedValue,
    reason: row.reason,
    status: safeStatus,
    createdBy: row.createdBy,
    createdByRole: row.createdByRole,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get('status');
    const moduleParam = searchParams.get('module');
    const yearParam = searchParams.get('year');
    const gudangParam = searchParams.get('gudangId');
    const searchParam = (searchParams.get('q') ?? '').trim().toLowerCase();
    const summaryOnly = searchParams.get('summary') === '1';

    const approvalScope = await resolveComplaintApprovalScope(ctx);
    const isReviewer = approvalScope.canReview;

    const accessWhere: Record<string, unknown> = {};
    if (!approvalScope.isGlobal) {
      if (isReviewer) {
        const orClauses: Record<string, unknown>[] = [{ createdBy: ctx.username }];
        if (approvalScope.allowedGudangs && approvalScope.allowedGudangs.length > 0) {
          orClauses.push({ gudangId: { in: approvalScope.allowedGudangs } });
        }
        accessWhere.OR = orClauses;
      } else {
        accessWhere.createdBy = ctx.username;
      }
    }

    const filterClauses: Record<string, unknown>[] = [accessWhere];
    if (moduleParam && moduleParam !== 'all' && isValidComplaintModule(moduleParam)) {
      filterClauses.push({ module: moduleParam });
    }
    if (yearParam && yearParam !== 'all') {
      const yr = parseInt(yearParam, 10);
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2100) {
        filterClauses.push({ year: yr });
      }
    }
    if (gudangParam && gudangParam !== 'all') {
      const gid = parseInt(gudangParam, 10);
      if (Number.isFinite(gid) && gid >= 1 && gid <= 14) {
        filterClauses.push({ gudangId: gid });
      }
    }

    const countWhere = filterClauses.length === 1 ? accessWhere : { AND: filterClauses };
    const groupedCounts = await prisma.kpiDataComplaint.groupBy({
      by: ['status'],
      where: countWhere,
      _count: { _all: true },
    });

    const counts: KpiComplaintCounts = { all: 0, pending: 0, approved: 0, rejected: 0 };
    for (const g of groupedCounts) {
      const n = g._count._all;
      counts.all += n;
      if (g.status === 'pending') counts.pending += n;
      else if (g.status === 'approved') counts.approved += n;
      else if (g.status === 'rejected') counts.rejected += n;
    }

    if (summaryOnly) {
      return NextResponse.json({
        counts,
        canReview: isReviewer,
        isGlobal: approvalScope.isGlobal,
        allowedGudangs: approvalScope.allowedGudangs,
      });
    }

    const listClauses = [...filterClauses];
    if (
      statusParam === 'pending' ||
      statusParam === 'approved' ||
      statusParam === 'rejected'
    ) {
      listClauses.push({ status: statusParam });
    }

    const rows = await prisma.kpiDataComplaint.findMany({
      where: listClauses.length === 1 ? listClauses[0] : { AND: listClauses },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });

    const filtered = searchParam
      ? rows.filter((r) =>
          [
            r.recordRef,
            r.fieldName,
            r.currentValue,
            r.proposedValue,
            r.reason,
            r.reviewNote,
            r.createdBy,
            r.reviewedBy ?? '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(searchParam)
        )
      : rows;

    return NextResponse.json({
      complaints: filtered.map((row) => ({
        ...serializeComplaint(row),
        canApprove: canApproveComplaintForScope({
          canReview: isReviewer,
          isGlobal: approvalScope.isGlobal,
          allowedGudangs: approvalScope.allowedGudangs,
          complaintGudangId: row.gudangId,
        }),
      })),
      counts,
      canReview: isReviewer,
      isGlobal: approvalScope.isGlobal,
      allowedGudangs: approvalScope.allowedGudangs,
    });
  } catch (err) {
    return respondError(err);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      throw new ApiError(400, 'Payload JSON tidak valid');
    }

    if (!isValidComplaintModule(body.module)) {
      throw new ApiError(400, 'Modul data pendukung tidak valid');
    }

    const yearRaw = Number(body.year);
    if (!Number.isInteger(yearRaw) || yearRaw < 2020 || yearRaw > 2100) {
      throw new ApiError(400, 'Tahun periode tidak valid');
    }

    let month: number | null = null;
    if (body.month !== null && body.month !== undefined && body.month !== '' && body.month !== 'all') {
      const m = Number(body.month);
      if (!Number.isInteger(m) || m < 1 || m > 12) {
        throw new ApiError(400, 'Bulan periode harus 1 sampai 12');
      }
      month = m;
    }

    const reason = cleanText(body.reason, 1500);
    if (reason.length < 5) {
      throw new ApiError(400, 'Alasan ketidaksesuaian wajib diisi minimal 5 karakter');
    }

    const baseFieldName = cleanText(body.fieldName, 120);
    const baseProposedValue = cleanText(body.proposedValue, 300);

    const rawGudang =
      body.gudangId === null || body.gudangId === undefined || body.gudangId === ''
        ? null
        : Number(body.gudangId);
    const defaultGudangId = resolveKpiWriteGudangId(
      ctx,
      rawGudang !== null && Number.isFinite(rawGudang) ? rawGudang : null,
      true
    );

    let targetOwner: string | null = null;
    const requestedTargetOwner = cleanText(body.targetOwner, 100);
    if (requestedTargetOwner) {
      const managers = await listOfficialKpiDataManagerUsernames(prisma);
      if (managers.includes(requestedTargetOwner)) {
        targetOwner = requestedTargetOwner;
      }
    }

    if (Array.isArray(body.items) && body.items.length > 0) {
      if (body.items.length > 500) {
        throw new ApiError(400, 'Maksimal 500 item per sekali pengajuan');
      }

      const entries = body.items.map((rawItem) => {
        const item = (rawItem ?? {}) as Record<string, unknown>;
        const itemRecordId = cleanText(item.recordId, 160);
        const itemRef = cleanText(item.recordRef, 160);
        const itemField = cleanText(item.fieldName, 120) || baseFieldName;
        const itemCurrent = cleanText(item.currentValue, 300);
        const itemProposed = cleanText(item.proposedValue, 300) || baseProposedValue;
        const itemRawGudang =
          item.gudangId === null || item.gudangId === undefined || item.gudangId === ''
            ? defaultGudangId
            : Number(item.gudangId);
        const itemGudangId = resolveKpiWriteGudangId(
          ctx,
          itemRawGudang !== null && Number.isFinite(itemRawGudang) ? itemRawGudang : null,
          true
        );

        if (!itemRef && !itemField && !itemCurrent && !itemProposed) {
          throw new ApiError(400, 'Setiap item yang dipilih harus memiliki referensi atau nilai');
        }

        return {
          module: body.module as string,
          year: yearRaw,
          month,
          gudangId: itemGudangId,
          targetOwner,
          recordId: itemRecordId,
          recordRef: itemRef,
          fieldName: itemField,
          currentValue: itemCurrent,
          proposedValue: itemProposed,
          reason,
          status: 'pending',
          createdBy: ctx.username,
          createdByRole: ctx.role,
        };
      });

      const createdRes = await prisma.kpiDataComplaint.createMany({
        data: entries,
      });

      return NextResponse.json(
        {
          createdCount: createdRes.count,
        },
        { status: 201 }
      );
    }

    const recordId = cleanText(body.recordId, 160);
    const recordRef = cleanText(body.recordRef, 160);
    const currentValue = cleanText(body.currentValue, 300);

    if (!recordRef && !baseFieldName && !currentValue && !baseProposedValue) {
      throw new ApiError(
        400,
        'Pilih minimal satu item atau isi referensi dokumen/baris, kolom, nilai saat ini, atau usulan perubahan'
      );
    }

    const created = await prisma.kpiDataComplaint.create({
      data: {
        module: body.module,
        year: yearRaw,
        month,
        gudangId: defaultGudangId,
        targetOwner,
        recordId,
        recordRef,
        fieldName: baseFieldName,
        currentValue,
        proposedValue: baseProposedValue,
        reason,
        status: 'pending',
        createdBy: ctx.username,
        createdByRole: ctx.role,
      },
    });

    return NextResponse.json(
      {
        complaint: serializeComplaint(created),
        complaints: [serializeComplaint(created)],
        createdCount: 1,
      },
      { status: 201 }
    );
  } catch (err) {
    return respondError(err);
  }
}
