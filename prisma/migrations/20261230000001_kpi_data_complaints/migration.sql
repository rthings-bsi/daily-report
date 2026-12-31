-- CreateTable
CREATE TABLE "KpiDataComplaint" (
    "id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER,
    "gudangId" INTEGER,
    "targetOwner" TEXT,
    "recordId" TEXT NOT NULL DEFAULT '',
    "recordRef" TEXT NOT NULL DEFAULT '',
    "fieldName" TEXT NOT NULL DEFAULT '',
    "currentValue" TEXT NOT NULL DEFAULT '',
    "proposedValue" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdBy" TEXT NOT NULL,
    "createdByRole" TEXT NOT NULL DEFAULT 'user',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiDataComplaint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KpiDataComplaint_status_createdAt_idx" ON "KpiDataComplaint"("status", "createdAt");

-- CreateIndex
CREATE INDEX "KpiDataComplaint_module_year_month_idx" ON "KpiDataComplaint"("module", "year", "month");

-- CreateIndex
CREATE INDEX "KpiDataComplaint_gudangId_status_idx" ON "KpiDataComplaint"("gudangId", "status");

-- CreateIndex
CREATE INDEX "KpiDataComplaint_createdBy_status_idx" ON "KpiDataComplaint"("createdBy", "status");

-- CreateIndex
CREATE INDEX "KpiDataComplaint_targetOwner_status_idx" ON "KpiDataComplaint"("targetOwner", "status");
