import * as XLSX from 'xlsx';
import { gudangFromSloc, GUDANG_LIST } from './gudang';
import {
  computePointsFromAchievement,
  DEFAULT_KPI_INDICATORS,
  evaluateKpiEntry,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  roundTo,
  type KpiIndicatorRule,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';
import { parseLocaleNumber } from './kpi-excel';
import { parseSetlPostDate } from './kpi-setl';

export interface MachineMasterItem {
  id?: string;
  machineCode: string;
  area: string;
  gudangId: number;
}

export const DEFAULT_KPI_MACHINES: Omit<MachineMasterItem, 'id'>[] = [
  // Existing (ex Area 01)
  { machineCode: 'CUTC-503', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-513', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-517', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTH-512', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTL-501', area: 'Existing', gudangId: 1 },
  { machineCode: 'CUTP-503', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-511', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTS-501', area: 'Existing', gudangId: 3 },
  { machineCode: 'CUTL-502', area: 'Existing', gudangId: 1 },
  // Existing (ex Area 02)
  { machineCode: 'CUTC-504', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-508', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-511', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-514', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-516', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTC-518', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-501', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-502', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-504', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-505', area: 'Existing', gudangId: 4 },
  { machineCode: 'CUTP-508', area: 'Existing', gudangId: 4 },
  { machineCode: 'DEB-502', area: 'Existing', gudangId: 4 },
  { machineCode: 'DEB-505', area: 'Existing', gudangId: 4 },
  { machineCode: 'EBR-511', area: 'Existing', gudangId: 4 },
  { machineCode: 'EBR-515', area: 'Existing', gudangId: 4 },
  // Exspansi (ex Area 03) — Gudang 12 kecuali DEB-510, EXSW-502, EXSW-503, EBR-507, HZS-501 (Gudang 13)
  { machineCode: 'CUTC-521', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTC-522', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTC-525', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTP-506', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTP-507', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTP-509', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTP-510', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'CUTP-512', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'DEB-510', area: 'Exspansi', gudangId: 13 },
  { machineCode: 'DEB-511', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'EXSW-501', area: 'Exspansi', gudangId: 12 },
  { machineCode: 'EXSW-502', area: 'Exspansi', gudangId: 13 },
  { machineCode: 'EBR-507', area: 'Exspansi', gudangId: 13 },
  { machineCode: 'EXSW-503', area: 'Exspansi', gudangId: 13 },
  { machineCode: 'HZS-501', area: 'Exspansi', gudangId: 13 },
];

export interface DowntimeSupplyParsedRow {
  year: number;
  month: number;
  tanggal: string; // YYYY-MM-DD
  customer: string;
  materialCode: string;
  excelArea: string;
  area: string;
  gudangId: number | null;
  orderNo: string;
  machineCode: string;
  tungguBahan: number;
  isOnTime: boolean;
}

export interface DowntimeSupplyMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    onTimeCount: number;
    downtimeCount: number;
    totalDowntimeMinutes: number;
    achPct: number;
  }[];
}

export interface DowntimeSupplyParseResult {
  rows: DowntimeSupplyParsedRow[];
  totalRows: number;
  onTimeRows: number;
  downtimeRows: number;
  totalDowntimeMinutes: number;
  datesCovered: string[];
  months: DowntimeSupplyMonthPreview[];
  unmappedMachines: string[];
  warnings: string[];
}

export interface DowntimeSupplyMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
}

export interface DowntimeSupplyMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface DowntimeSupplyYearSummary {
  totalTransactions: number;
  totalOnTime: number;
  totalDowntimeCount: number;
  totalDowntimeMinutes: number;
  overallAchPct: number | null;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readCodeCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.trim();
  }
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? String(Math.trunc(cell.v)) : '';
  }
  return String(cell.v).trim();
}

/**
 * Parse Gudang ID from free-form Area/Gd text like "Gudang 13", "Gd 4", or "5M01".
 */
export function parseGudangFromAreaText(text: string): number | null {
  const clean = text.trim();
  if (!clean) return null;

  const numMatch = clean.match(/(?:gudang|gd)\s*(\d{1,2})/i);
  if (numMatch) {
    const id = parseInt(numMatch[1], 10);
    if (id >= 1 && id <= 14) return id;
  }

  return gudangFromSloc(clean);
}

export function normalizeMachineKey(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Resolve Area and Gudang ID prioritizing the Machine Master map,
 * falling back to the raw Excel Area column if the machine is not in the master list.
 */
export function resolveMachineMapping(
  machineCode: string,
  excelArea: string,
  masterMap: Map<string, { area: string; gudangId: number }>
): { area: string; gudangId: number | null; fromMaster: boolean } {
  const exactKey = machineCode.trim().toUpperCase();
  const normKey = normalizeMachineKey(machineCode);
  const master =
    (exactKey ? masterMap.get(exactKey) : undefined) ??
    (normKey ? masterMap.get(normKey) : undefined);
  if (master) {
    return { area: master.area, gudangId: master.gudangId, fromMaster: true };
  }
  return {
    area: excelArea.trim(),
    gudangId: parseGudangFromAreaText(excelArea),
    fromMaster: false,
  };
}

export function buildMachineMasterMap(
  masterList?: MachineMasterItem[]
): Map<string, { area: string; gudangId: number }> {
  const list = masterList && masterList.length > 0 ? masterList : DEFAULT_KPI_MACHINES;
  const map = new Map<string, { area: string; gudangId: number }>();
  for (const item of list) {
    const exactKey = item.machineCode.trim().toUpperCase();
    const normKey = normalizeMachineKey(item.machineCode);
    const val = { area: item.area.trim(), gudangId: item.gudangId };
    if (exactKey) map.set(exactKey, val);
    if (normKey && !map.has(normKey)) map.set(normKey, val);
  }
  return map;
}

export function parseDowntimeSupplyWorkbook(
  buffer: Buffer | Uint8Array,
  masterList?: MachineMasterItem[]
): DowntimeSupplyParseResult {
  const isNodeBuffer = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer);
  const wb = XLSX.read(buffer, {
    type: isNodeBuffer ? 'buffer' : 'array',
    cellNF: true,
    cellText: true,
  });
  const masterMap = buildMachineMasterMap(masterList);

  const rows: DowntimeSupplyParsedRow[] = [];
  const warnings: string[] = [];
  const unmappedSet = new Set<string>();

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const ref = ws['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);

    let headerRow = -1;
    let colCustomer = -1;
    let colMaterial = -1;
    let colArea = -1;
    let colTanggal = -1;
    let colOrder = -1;
    let colMachine = -1;
    let colTunggu = -1;

    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r++) {
      let fCust = -1;
      let fMat = -1;
      let fArea = -1;
      let fTgl = -1;
      let fOrd = -1;
      let fMesin = -1;
      let fTunggu = -1;

      for (let c = range.s.c; c <= Math.min(range.e.c, 25); c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
        const h = normHeader(cell?.w ?? cell?.v);
        if (!h) continue;

        if (h === 'customer' || h === 'cust' || h === 'pelanggan') fCust = c;
        else if (h === 'kodematerial' || h === 'material' || h === 'matnr') fMat = c;
        else if (h === 'area' || h === 'gudang' || h === 'gd') fArea = c;
        else if (h === 'tanggal' || h === 'tgl' || h === 'date' || h === 'postdate') fTgl = c;
        else if (h === 'order' || h === 'orderno' || h === 'noorder' || h === 'aufnr') fOrd = c;
        else if (h === 'kodemesin' || h === 'mesin' || h === 'machine' || h === 'machinecode' || h === 'workcentre') fMesin = c;
        else if (h === 'tunggubahan' || h === 'downtime' || h === 'menit' || h === 'durasi') fTunggu = c;
      }

      if (fTgl !== -1 && (fMesin !== -1 || fTunggu !== -1)) {
        headerRow = r;
        colCustomer = fCust;
        colMaterial = fMat;
        colArea = fArea;
        colTanggal = fTgl;
        colOrder = fOrd;
        colMachine = fMesin;
        colTunggu = fTunggu;
        break;
      }
    }

    if (headerRow === -1) continue;

    for (let r = headerRow + 1; r <= range.e.r; r++) {
      const cCust = colCustomer >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colCustomer })] as XLSX.CellObject | undefined) : undefined;
      const cMat = colMaterial >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colMaterial })] as XLSX.CellObject | undefined) : undefined;
      const cArea = colArea >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colArea })] as XLSX.CellObject | undefined) : undefined;
      const cTgl = ws[XLSX.utils.encode_cell({ r, c: colTanggal })] as XLSX.CellObject | undefined;
      const cOrd = colOrder >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colOrder })] as XLSX.CellObject | undefined) : undefined;
      const cMesin = colMachine >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colMachine })] as XLSX.CellObject | undefined) : undefined;
      const cTunggu = colTunggu >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colTunggu })] as XLSX.CellObject | undefined) : undefined;

      const customer = cleanStr(cCust?.w ?? cCust?.v);
      const materialCode = cleanStr(cMat?.w ?? cMat?.v);
      const excelArea = cleanStr(cArea?.w ?? cArea?.v);
      const orderNo = readCodeCell(cOrd);
      const machineCode = cleanStr(cMesin?.w ?? cMesin?.v).toUpperCase();

      if (!cTgl?.v && !customer && !materialCode && !orderNo && !machineCode) continue;

      const parsedDate = parseSetlPostDate(cTgl);
      if (!parsedDate) {
        if (customer || materialCode || orderNo || machineCode) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Tanggal "${cleanStr(cTgl?.w ?? cTgl?.v)}" tidak valid.`);
        }
        continue;
      }

      const rawNum = cTunggu ? parseLocaleNumber(cTunggu.v ?? cTunggu.w) : 0;
      const tungguBahan = roundTo(Math.max(0, rawNum ?? 0), 2);
      const isOnTime = tungguBahan <= 0;

      const mapped = resolveMachineMapping(machineCode, excelArea, masterMap);
      if (machineCode && !mapped.fromMaster) {
        unmappedSet.add(machineCode);
      }

      rows.push({
        year: parsedDate.year,
        month: parsedDate.month,
        tanggal: parsedDate.postDate,
        customer,
        materialCode,
        excelArea,
        area: mapped.area,
        gudangId: mapped.gudangId,
        orderNo,
        machineCode,
        tungguBahan,
        isOnTime,
      });
    }
  }

  if (rows.length === 0 && warnings.length === 0) {
    warnings.push(
      'Tidak ditemukan header kolom Downtime Supply (Customer, Kode Material, Tanggal, Order, Kode Mesin, Tunggu Bahan).'
    );
  }

  const unmappedMachines = Array.from(unmappedSet).sort();
  if (unmappedMachines.length > 0) {
    warnings.push(
      `Kode Mesin belum terdaftar di Master Mesin (fallback ke kolom Area Excel): ${unmappedMachines.join(', ')}`
    );
  }

  const summary = summarizeDowntimeSupplyRows(rows);
  return {
    rows,
    ...summary,
    unmappedMachines,
    warnings,
  };
}

export function summarizeDowntimeSupplyRows(rows: DowntimeSupplyParsedRow[]): {
  totalRows: number;
  onTimeRows: number;
  downtimeRows: number;
  totalDowntimeMinutes: number;
  datesCovered: string[];
  months: DowntimeSupplyMonthPreview[];
} {
  const dateSet = new Set<string>();
  let onTimeRows = 0;
  let downtimeRows = 0;
  let totalDowntimeMinutes = 0;

  const monthMap = new Map<
    string,
    {
      year: number;
      month: number;
      totalCount: number;
      onTimeCount: number;
      downtimeCount: number;
      totalDowntimeMinutes: number;
      dates: Set<string>;
      gudangs: Map<
        number,
        { totalCount: number; onTimeCount: number; downtimeCount: number; totalDowntimeMinutes: number }
      >;
    }
  >();

  for (const row of rows) {
    dateSet.add(row.tanggal);
    if (row.isOnTime) onTimeRows++;
    else downtimeRows++;
    totalDowntimeMinutes += row.tungguBahan;

    const mKey = `${row.year}-${String(row.month).padStart(2, '0')}`;
    let mg = monthMap.get(mKey);
    if (!mg) {
      mg = {
        year: row.year,
        month: row.month,
        totalCount: 0,
        onTimeCount: 0,
        downtimeCount: 0,
        totalDowntimeMinutes: 0,
        dates: new Set(),
        gudangs: new Map(),
      };
      monthMap.set(mKey, mg);
    }
    mg.totalCount++;
    if (row.isOnTime) mg.onTimeCount++;
    else mg.downtimeCount++;
    mg.totalDowntimeMinutes += row.tungguBahan;
    mg.dates.add(row.tanggal);

    const gKey = row.gudangId ?? 0;
    const gg = mg.gudangs.get(gKey) ?? {
      totalCount: 0,
      onTimeCount: 0,
      downtimeCount: 0,
      totalDowntimeMinutes: 0,
    };
    gg.totalCount++;
    if (row.isOnTime) gg.onTimeCount++;
    else gg.downtimeCount++;
    gg.totalDowntimeMinutes += row.tungguBahan;
    mg.gudangs.set(gKey, gg);
  }

  const months: DowntimeSupplyMonthPreview[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, mg]) => ({
      year: mg.year,
      month: mg.month,
      label: `${KPI_MONTHS[mg.month - 1]} ${mg.year}`,
      totalCount: mg.totalCount,
      onTimeCount: mg.onTimeCount,
      downtimeCount: mg.downtimeCount,
      totalDowntimeMinutes: roundTo(mg.totalDowntimeMinutes, 2),
      achPct: mg.totalCount > 0 ? roundTo((mg.onTimeCount / mg.totalCount) * 100, 2) : 0,
      datesCovered: Array.from(mg.dates).sort(),
      gudangBreakdown: Array.from(mg.gudangs.entries())
        .sort(([a], [b]) => (a === 0 ? 999 : a) - (b === 0 ? 999 : b))
        .map(([gId, stats]) => ({
          gudangId: gId === 0 ? null : gId,
          gudangName:
            gId === 0
              ? 'Area Lainnya'
              : GUDANG_LIST.find((g) => g.gudangId === gId)?.name ?? `Gudang ${gId}`,
          totalCount: stats.totalCount,
          onTimeCount: stats.onTimeCount,
          downtimeCount: stats.downtimeCount,
          totalDowntimeMinutes: roundTo(stats.totalDowntimeMinutes, 2),
          achPct: stats.totalCount > 0 ? roundTo((stats.onTimeCount / stats.totalCount) * 100, 2) : 0,
        })),
    }));

  return {
    totalRows: rows.length,
    onTimeRows,
    downtimeRows,
    totalDowntimeMinutes: roundTo(totalDowntimeMinutes, 2),
    datesCovered: Array.from(dateSet).sort(),
    months,
  };
}

export function getDefaultWipSupplyRule(indicators?: KpiIndicatorRule[]): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'wip_supply') ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'wip_supply')!
  );
}

export function computeDowntimeSupplyMonthlyMetrics(params: {
  monthlyTotals: DowntimeSupplyMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): {
  months: DowntimeSupplyMonthlyComputed[];
  summary: DowntimeSupplyYearSummary;
} {
  const rule = getDefaultWipSupplyRule(params.indicatorRule ? [params.indicatorRule] : undefined);
  const byMonth = new Map<number, DowntimeSupplyMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const months: DowntimeSupplyMonthlyComputed[] = [];
  let totalTransactions = 0;
  let totalOnTime = 0;
  let totalDowntimeCount = 0;
  let totalDowntimeMinutes = 0;
  let sumAch = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData && curr.totalCount > 0);
    const totalCount = curr?.totalCount ?? 0;
    const onTimeCount = curr?.onTimeCount ?? 0;
    const downtimeCount = curr?.downtimeCount ?? 0;
    const downtimeMinutes = roundTo(curr?.totalDowntimeMinutes ?? 0, 2);

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData) {
      monthsWithData++;
      totalTransactions += totalCount;
      totalOnTime += onTimeCount;
      totalDowntimeCount += downtimeCount;
      totalDowntimeMinutes += downtimeMinutes;

      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: onTimeCount,
          denominator: totalCount,
        },
        rule
      );
      achievementPct = evaluated.achievementPct;
      tier = evaluated.tier;
      tierScore = evaluated.tierScore;
      points = evaluated.points;
      if (achievementPct !== null) sumAch += achievementPct;
    }

    months.push({
      month: m,
      label: KPI_MONTHS[m - 1],
      shortLabel: KPI_MONTHS_SHORT[m - 1],
      hasData,
      totalCount,
      onTimeCount,
      downtimeCount,
      totalDowntimeMinutes: downtimeMinutes,
      achievementPct,
      tier,
      tierScore,
      points,
    });
  }

  const avgAchPct = monthsWithData > 0 ? roundTo(sumAch / monthsWithData, 2) : null;

  return {
    months,
    summary: {
      totalTransactions,
      totalOnTime,
      totalDowntimeCount,
      totalDowntimeMinutes: roundTo(totalDowntimeMinutes, 2),
      overallAchPct:
        totalTransactions > 0 ? roundTo((totalOnTime / totalTransactions) * 100, 2) : null,
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
    },
  };
}

export function buildDowntimeSupplyTemplateWorkbookBuffer(): Buffer {
  const aoa: (string | number)[][] = [
    ['Customer', 'Kode Material', 'Tanggal', 'Order', 'Kode Mesin', 'Tunggu Bahan'],
    ['RODA PRIMA LANCAR', 'XCB10CGC0220+07400', '02/01/2026', '408820', 'CUTP-506', 15],
    ['RODA PRIMA LANCAR', 'XCB10CGC0220+07400', '02/01/2026', '408820', 'CUTP-506', 15],
    ['NUSA TOYOTETSU', 'X1B10CGC0190+13500', '02/01/2026', '409178', 'CUTP-506', 10],
    ['PT SPINDO', 'H3B08EBR0455-06000', '02/01/2026', '409200', 'CUTC-504', 0],
    ['PT SPINDO', 'H3B08EBR0455-06000', '02/01/2026', '409201', 'CUTL-501', 0],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 22 },
    { wch: 24 },
    { wch: 13 },
    { wch: 12 },
    { wch: 14 },
    { wch: 15 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Downtime_Supply');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
