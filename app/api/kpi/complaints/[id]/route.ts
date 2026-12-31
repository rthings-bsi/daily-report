import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { canEditKpiTabs } from '@/lib/kpi-server';
import { resolveComplaintApprovalScope } from '@/lib/kpi-complaint-approvers-server';
import { applyApprovedComplaint } from '@/lib/kpi-complaint-apply-server';
import {
  canApproveComplaintForScope,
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

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  if (!canEditKpiTabs(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: hanya supervisor / pengelola data KPI yang dapat melakukan approval atau reject' },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) throw new ApiError(400, 'Payload JSON tidak valid');

    const action = body.action;
    if (action !== 'approve' && action !== 'reject') {
      throw new ApiError(400, 'Aksi harus berupa approve atau reject');
    }

    const reviewNote = cleanText(body.reviewNote, 1000);
    if (action === 'reject' && reviewNote.length < 3) {
      throw new ApiError(400, 'Alasan penolakan wajib diisi minimal 3 karakter');
    }

    const existing = await prisma.kpiDataComplaint.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Pengajuan perubahan tidak ditemukan');

    const approvalScope = await resolveComplaintApprovalScope(ctx);
    const allowedApprove = canApproveComplaintForScope({
      canReview: approvalScope.canReview,
      isGlobal: approvalScope.isGlobal,
      allowedGudangs: approvalScope.allowedGudangs,
      complaintGudangId: existing.gudangId,
    });
    if (!allowedApprove) {
      throw new ApiError(
        403,
        existing.gudangId !== null
          ? `Forbidden: hanya SPV Gudang ${existing.gudangId} atau admin yang dapat menyetujui/menolak pengajuan ini`
          : 'Forbidden: hanya admin yang dapat menyetujui/menolak pengajuan tingkat Dept/Umum'
      );
    }

    const nextStatus: KpiComplaintStatus = action === 'approve' ? 'approved' : 'rejected';
    const updatedCount = await prisma.kpiDataComplaint.updateMany({
      where: { id, status: 'pending' },
      data: {
        status: nextStatus,
        reviewedBy: ctx.username,
        reviewedAt: new Date(),
        reviewNote,
      },
    });

    if (updatedCount.count === 0) {
      throw new ApiError(409, 'Pengajuan ini sudah diproses sebelumnya');
    }

    const updated = await prisma.kpiDataComplaint.findUnique({ where: { id } });
    if (!updated) throw new ApiError(404, 'Pengajuan perubahan tidak ditemukan');

    let applied = false;
    let applyMessage = '';
    if (action === 'approve') {
      const applyRes = await applyApprovedComplaint(prisma, updated);
      applied = applyRes.applied;
      applyMessage = applyRes.message;
    }

    return NextResponse.json({
      complaint: serializeComplaint(updated),
      applied,
      applyMessage,
    });
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { id } = await context.params;
    const existing = await prisma.kpiDataComplaint.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Pengajuan perubahan tidak ditemukan');

    if (!ctx.isAdmin && existing.createdBy !== ctx.username) {
      throw new ApiError(403, 'Forbidden: Anda hanya dapat membatalkan pengajuan milik sendiri');
    }

    if (existing.status !== 'pending') {
      throw new ApiError(409, 'Hanya pengajuan berstatus menunggu yang dapat dibatalkan');
    }

    const deleted = await prisma.kpiDataComplaint.deleteMany({
      where: {
        id,
        status: 'pending',
        ...(ctx.isAdmin ? {} : { createdBy: ctx.username }),
      },
    });

    if (deleted.count === 0) {
      throw new ApiError(409, 'Pengajuan sudah diproses atau dibatalkan');
    }

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return respondError(err);
  }
}
