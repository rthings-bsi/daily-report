import type { KpiIndicatorRule, KpiMonthlyEntryInput } from './kpi';
import { collectChangeBatchSyncEntries } from './kpi-change-batch-server';
import { collectDowntimeSupplySyncEntries } from './kpi-downtime-supply-server';
import { collectMaterialQualitySyncEntries } from './kpi-material-quality-server';
import { collectPickStageSyncEntries } from './kpi-pick-stage-server';
import {
  listOfficialKpiDataManagerUsernames,
  resolveOfficialKpiModuleOwner,
  saveKpiModuleLinkForOwnerTx,
  saveKpiSlowMovingPlanForOwnerTx,
  type KpiModuleLinkKey,
  type KpiModuleModelKey,
  type KpiStoredSlowMovingPlan,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';
import { collectSetlSyncEntries } from './kpi-setl-server';
import { collectSlowMovingSyncEntries } from './kpi-slow-moving-server';
import {
  collectOnTimeDeliverySyncEntries,
  resolveOfficialOtdOwner,
} from './kpi-on-time-delivery-server';
import {
  collectTransactionAccuracySyncEntries,
  resolveOfficialTxAccOwner,
} from './kpi-transaction-accuracy-server';

export interface CollectedKpiModulesResult {
  entries: KpiMonthlyEntryInput[];
  existingSmPlan: KpiStoredSlowMovingPlan | null;
  hasSmPlan: boolean;
  notesMeta: Array<{
    skipped: boolean;
    label: string;
    indicatorCode: string;
    hasData: boolean;
    isSlowMoving?: boolean;
  }>;
}

/**
 * Mengumpulkan entri bulanan dari seluruh modul KPI pendukung secara paralel
 * tanpa menahan transaksi database.
 */
export async function collectAllKpiModulesData(
  client: PrismaLike,
  params: {
    owner: string;
    year: number;
    gudangId: number;
    gudangIds?: number[];
    indicators: KpiIndicatorRule[];
    useOfficialDataSource?: boolean;
  }
): Promise<CollectedKpiModulesResult> {
  const { owner, year, gudangId, gudangIds, indicators, useOfficialDataSource } = params;

  const emptyEntries = { entries: [] as KpiMonthlyEntryInput[], skipped: false, totalCount: 0 };
  let smOwner: string | null = owner;
  let setlOwner: string | null = owner;
  let dsOwner: string | null = owner;
  let cbOwner: string | null = owner;
  let psOwner: string | null = owner;
  let mqOwner: string | null = owner;
  let txAccOwner: string | null = owner;
  let otdOwner: string | null = owner;

  if (useOfficialDataSource) {
    const managerUsernames = await listOfficialKpiDataManagerUsernames(client);
    const gudangWhere =
      gudangId > 0
        ? { gudangId }
        : gudangIds && gudangIds.length > 0
          ? { gudangId: { in: gudangIds } }
          : {};
    const resolveMod = (modelProp: KpiModuleModelKey) =>
      resolveOfficialKpiModuleOwner(client, { modelProp, gudangWhere, year, managerUsernames });
    [smOwner, setlOwner, dsOwner, cbOwner, psOwner, mqOwner, txAccOwner, otdOwner] = await Promise.all([
      resolveMod('kpiSlowMovingRecord'),
      resolveMod('kpiSetlRecord'),
      resolveMod('kpiDowntimeSupplyRecord'),
      resolveMod('kpiChangeBatchRecord'),
      resolveMod('kpiPickStageRecord'),
      resolveMod('kpiMaterialQualityRecord'),
      indicators.some((i) => i.code === 'transaction_accuracy')
        ? resolveOfficialTxAccOwner(client, { year, gudangId, gudangIds, managerUsernames })
        : Promise.resolve(null),
      indicators.some((i) => i.code === 'on_time_delivery')
        ? resolveOfficialOtdOwner(client, { year, managerUsernames })
        : Promise.resolve(null),
    ]);
  }

  const [sm, setl, ds, cb, ps, mq, txAcc, otd] = await Promise.all([
    smOwner
      ? collectSlowMovingSyncEntries(client, {
          year,
          gudangId,
          gudangIds,
          ownerUsername: smOwner,
          planOwnerUsername: useOfficialDataSource ? owner : undefined,
          indicators,
        })
      : Promise.resolve({ entries: [] as KpiMonthlyEntryInput[], planRow: null, skipped: false, hasPlan: false }),
    setlOwner
      ? collectSetlSyncEntries(client, { year, gudangId, gudangIds, ownerUsername: setlOwner, indicators })
      : Promise.resolve(emptyEntries),
    dsOwner
      ? collectDowntimeSupplySyncEntries(client, { year, gudangId, gudangIds, ownerUsername: dsOwner, indicators })
      : Promise.resolve(emptyEntries),
    cbOwner
      ? collectChangeBatchSyncEntries(client, { year, gudangId, gudangIds, ownerUsername: cbOwner, indicators })
      : Promise.resolve(emptyEntries),
    psOwner
      ? collectPickStageSyncEntries(client, { year, gudangId, gudangIds, ownerUsername: psOwner, indicators })
      : Promise.resolve(emptyEntries),
    mqOwner
      ? collectMaterialQualitySyncEntries(client, { year, gudangId, gudangIds, ownerUsername: mqOwner, indicators })
      : Promise.resolve({ ...emptyEntries, ruleCode: 'pipa_nc_sortir' }),
    txAccOwner
      ? collectTransactionAccuracySyncEntries(client, {
          year,
          gudangId,
          gudangIds,
          ownerUsername: txAccOwner,
          indicators,
        })
      : Promise.resolve({
          ...emptyEntries,
          skipped: !indicators.some((i) => i.code === 'transaction_accuracy'),
        }),
    otdOwner
      ? collectOnTimeDeliverySyncEntries(client, {
          year,
          gudangId,
          ownerUsername: otdOwner,
          indicators,
        })
      : Promise.resolve({
          ...emptyEntries,
          skipped: !indicators.some((i) => i.code === 'on_time_delivery'),
        }),
  ]);

  const entries: KpiMonthlyEntryInput[] = [
    ...sm.entries,
    ...setl.entries,
    ...ds.entries,
    ...cb.entries,
    ...ps.entries,
    ...mq.entries,
    ...txAcc.entries,
    ...otd.entries,
  ];

  const notesMeta = [
    {
      skipped: sm.skipped,
      label: 'Slow Moving',
      indicatorCode: sm.entries[0]?.indicatorCode ?? 'pemanfaatan_sm',
      hasData: sm.hasPlan,
      isSlowMoving: true,
    },
    {
      skipped: setl.skipped,
      label: 'SETL Timeliness',
      indicatorCode: setl.entries[0]?.indicatorCode ?? 'setl_timeliness',
      hasData: setl.totalCount > 0,
    },
    {
      skipped: ds.skipped,
      label: 'Downtime Supply (WIP)',
      indicatorCode: ds.entries[0]?.indicatorCode ?? 'wip_supply',
      hasData: ds.totalCount > 0,
    },
    {
      skipped: cb.skipped,
      label: 'Change Batch',
      indicatorCode: cb.entries[0]?.indicatorCode ?? 'change_batch',
      hasData: cb.totalCount > 0,
    },
    {
      skipped: ps.skipped,
      label: 'Pick & Stage',
      indicatorCode: ps.entries[0]?.indicatorCode ?? 'pick_stage',
      hasData: ps.totalCount > 0,
    },
    {
      skipped: mq.skipped,
      label: 'Material Quality',
      indicatorCode: mq.ruleCode,
      hasData: mq.totalCount > 0,
    },
    {
      skipped: txAcc.skipped,
      label: 'Transaction Accuracy',
      indicatorCode: 'transaction_accuracy',
      hasData: txAcc.totalCount > 0,
    },
    {
      skipped: otd.skipped,
      label: 'On Time Delivery',
      indicatorCode: 'on_time_delivery',
      hasData: otd.totalCount > 0,
    },
  ];

  return {
    entries,
    existingSmPlan: sm.planRow,
    hasSmPlan: sm.hasPlan,
    notesMeta,
  };
}

/** Membuat ringkasan status sinkronisasi per modul dari hasil akhir scorecard. */
export function formatKpiPullNotes(
  collected: CollectedKpiModulesResult,
  assessment: SerializedKpiAssessment,
  year: number
): string[] {
  const notes: string[] = [];
  for (const item of collected.notesMeta) {
    if (item.skipped) continue;
    if (item.isSlowMoving) {
      const count = assessment.entries.filter((e) => e.indicatorCode === item.indicatorCode).length;
      notes.push(
        item.hasData
          ? `${item.label}: ${count} bln tersinkron`
          : `${item.label}: perlu isi Rencana (Plan) di tab Slow Moving untuk hitung Ach%`
      );
      continue;
    }
    const count = assessment.entries.filter((e) => e.indicatorCode === item.indicatorCode).length;
    notes.push(
      item.hasData
        ? `${item.label}: ${count} bln tersinkron`
        : `${item.label}: belum ada data terupload di ${year}`
    );
  }
  return notes;
}

const MODULE_MODEL_LINKS: Array<{ modelProp: string; moduleKey: KpiModuleLinkKey }> = [
  { modelProp: 'kpiSetlRecord', moduleKey: 'setl_timeliness' },
  { modelProp: 'kpiDowntimeSupplyRecord', moduleKey: 'wip_supply' },
  { modelProp: 'kpiChangeBatchRecord', moduleKey: 'change_batch' },
  { modelProp: 'kpiPickStageRecord', moduleKey: 'pick_stage' },
  { modelProp: 'kpiMaterialQualityRecord', moduleKey: 'material_quality' },
];

/** Menyimpan tautan scorecard ke seluruh modul KPI aktif di dalam transaksi. */
export async function saveAllKpiModuleLinksTx(
  tx: PrismaLike,
  params: {
    owner: string;
    year: number;
    gudangId: number;
    assessmentId: string;
    updatedBy: string;
    existingSmPlan: KpiStoredSlowMovingPlan | null;
  }
): Promise<void> {
  const ownSmPlan =
    params.existingSmPlan && params.existingSmPlan.owner === params.owner
      ? params.existingSmPlan
      : null;
  await saveKpiSlowMovingPlanForOwnerTx(tx, {
    owner: params.owner,
    year: params.year,
    gudangId: params.gudangId,
    baselinePrevYearDecKg: ownSmPlan?.baselinePrevYearDecKg ?? null,
    monthlyPlanKgJson: ownSmPlan?.monthlyPlanKgJson ?? '{}',
    linkedAssessmentId: params.assessmentId,
    updatedBy: params.updatedBy,
  });

  for (const m of MODULE_MODEL_LINKS) {
    const clientRecord = tx as unknown as Record<string, unknown>;
    if (!(m.modelProp in clientRecord) || !clientRecord[m.modelProp]) continue;
    await saveKpiModuleLinkForOwnerTx(tx, {
      owner: params.owner,
      moduleKey: m.moduleKey,
      year: params.year,
      gudangId: params.gudangId,
      linkedAssessmentId: params.assessmentId,
      updatedBy: params.updatedBy,
    });
  }
  await saveKpiModuleLinkForOwnerTx(tx, {
    owner: params.owner,
    moduleKey: 'transaction_accuracy',
    year: params.year,
    gudangId: params.gudangId,
    linkedAssessmentId: params.assessmentId,
    updatedBy: params.updatedBy,
  });
  await saveKpiModuleLinkForOwnerTx(tx, {
    owner: params.owner,
    moduleKey: 'on_time_delivery',
    year: params.year,
    gudangId: 0,
    linkedAssessmentId: params.assessmentId,
    updatedBy: params.updatedBy,
  });
}
