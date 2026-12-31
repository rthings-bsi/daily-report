import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { canEditKpiTabs, invalidateKpiCaches } from '@/lib/kpi-server';
import { resolveComplaintApprovalScope } from '@/lib/kpi-complaint-approvers-server';
import { applyApprovedComplaint } from '@/lib/kpi-complaint-apply-server';
import {
  canApproveComplaintForScope,
  type KpiComplaintStatus,
} from '@/lib/kpi-complaints';

export const dynamic = 'force-dynamic';

const MAX_BULK_REVIEW = 500;

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

export async function POST(req: NextRequest) {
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

    const rawIds = Array.isArray(body.ids) ? body.ids : [];
    const ids = Array.from(
      new Set(rawIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))
    );
    if (ids.length === 0) {
      throw new ApiError(400, 'Pilih minimal 1 pengajuan berstatus menunggu');
    }
    if (ids.length > MAX_BULK_REVIEW) {
      throw new ApiError(400, `Maksimal ${MAX_BULK_REVIEW} pengajuan per sekali proses masal`);
    }

    const rows = await prisma.kpiDataComplaint.findMany({
      where: { id: { in: ids }, status: 'pending' },
    });

    const approvalScope = await resolveComplaintApprovalScope(ctx);
    const eligible = rows.filter((r) =>
      canApproveComplaintForScope({
        canReview: approvalScope.canReview,
        isGlobal: approvalScope.isGlobal,
        allowedGudangs: approvalScope.allowedGudangs,
        complaintGudangId: r.gudangId,
      })
    );

    const skippedCount = ids.length - eligible.length;
    if (eligible.length === 0) {
      throw new ApiError(
        409,
        'Tidak ada pengajuan menunggu dalam cakupan Anda yang bisa diproses'
      );
    }

    const nextStatus: KpiComplaintStatus = action === 'approve' ? 'approved' : 'rejected';
    const reviewedAt = new Date();
    const eligibleIds = eligible.map((r) => r.id);

    const updateRes = await prisma.kpiDataComplaint.updateMany({
      where: { id: { in: eligibleIds }, status: 'pending' },
      data: {
        status: nextStatus,
        reviewedBy: ctx.username,
        reviewedAt,
        reviewNote,
      },
    });

    let appliedCount = 0;
    let failedApplyCount = 0;
    if (action === 'approve') {
      for (const row of eligible) {
        const res = await applyApprovedComplaint(prisma, row);
        if (res.applied) appliedCount += 1;
        else failedApplyCount += 1;
      }
      await invalidateKpiCaches(prisma);
    }

    const processedCount = updateRes.count;
    const message =
      action === 'approve'
        ? `${processedCount} pengajuan disetujui (${appliedCount} baris data diperbarui${
            failedApplyCount > 0 ? `, ${failedApplyCount} perlu dicek manual` : ''
          }${skippedCount > 0 ? `, ${skippedCount} dilewati` : ''}). Klik Sinkronkan scorecard bila perlu.`
        : `${processedCount} pengajuan ditolak${skippedCount > 0 ? ` (${skippedCount} dilewati)` : ''}.`;

    return NextResponse.json({
      processedCount,
      appliedCount,
      failedApplyCount,
      skippedCount,
      message,
    });
  } catch (err) {
    return respondError(err);
  }
}
