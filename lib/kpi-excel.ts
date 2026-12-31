import * as XLSX from 'xlsx';
import {
  computeAssessmentSummary,
  DEFAULT_KPI_GRADE_SCALE,
  DEFAULT_KPI_INDICATORS,
  DEFAULT_KPI_SIGNOFF,
  evaluateKpiEntry,
  formatSignOffLabel,
  KPI_MONTHS,
  normalizeKpiSignOff,
  parseMonthIdentifier,
  roundTo,
  slugifyIndicatorCode,
  type KpiComputedEntry,
  type KpiGradeThreshold,
  type KpiIndicatorRule,
  type KpiMonthlyEntryInput,
  type KpiSignOffConfig,
  type KpiThresholdRule,
} from './kpi';

export type KpiUploadFormat = 'spindo_form' | 'raw_data';

export interface ParsedKpiEmployeePayload {
  employeeName: string;
  absentNo: string;
  periode: number;
  division: string;
  department: string;
  jabatan: string;
  formNo: string;
  revision: string;
  gudangId?: number | null;
  sourceType: KpiUploadFormat;
  indicators: KpiIndicatorRule[];
  gradeScale: KpiGradeThreshold[];
  signOff: KpiSignOffConfig;
  entries: KpiMonthlyEntryInput[];
  warnings: string[];
  sheetName?: string;
}

export interface ParsedKpiWorkbookResult {
  format: KpiUploadFormat;
  employees: ParsedKpiEmployeePayload[];
  warnings: string[];
}

function cleanText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\r\n/g, '\n').trim();
}

function normStr(val: unknown): string {
  return cleanText(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Parse a decimal number supporting Indonesian commas ("49,8", "225,90%") and dots.
 */
export function parseLocaleNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }

  let s = String(val).trim();
  if (!s || s === '-' || s === '—') return null;

  s = s.replace(/%/g, '').replace(/\s+/g, '');
  if (!s) return null;

  if (s.includes(',') && s.includes('.')) {
    if (s.indexOf('.') < s.indexOf(',')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }

  const num = parseFloat(s);
  return Number.isFinite(num) ? num : null;
}

function getCellObj(ws: XLSX.WorkSheet, r: number, c: number): XLSX.CellObject | undefined {
  const addr = XLSX.utils.encode_cell({ r, c });
  return ws[addr] as XLSX.CellObject | undefined;
}

/**
 * Read cell text value resolving merged cells if the cell itself is empty.
 */
function getMergedCellText(ws: XLSX.WorkSheet, r: number, c: number): string {
  const direct = getCellObj(ws, r, c);
  if (direct && direct.v !== undefined && direct.v !== null && String(direct.v).trim() !== '') {
    return cleanText(direct.w ?? direct.v);
  }
  const merges = ws['!merges'] ?? [];
  for (const m of merges) {
    if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
      const origin = getCellObj(ws, m.s.r, m.s.c);
      if (origin && origin.v !== undefined && origin.v !== null) {
        return cleanText(origin.w ?? origin.v);
      }
    }
  }
  return '';
}

/**
 * Read a percentage cell safely (handles Excel 0.96 formatted as "96%", text "49,8%", or plain 96).
 */
function parsePercentCell(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return null;

  const formatted = typeof cell.w === 'string' ? cell.w.trim() : '';
  const fmtCode = typeof cell.z === 'string' ? cell.z : '';

  if (formatted.includes('%')) {
    return parseLocaleNumber(formatted);
  }

  if (typeof cell.v === 'string') {
    const trimmed = cell.v.trim();
    if (!trimmed) return null;
    return parseLocaleNumber(trimmed);
  }

  if (typeof cell.v === 'number') {
    if (!Number.isFinite(cell.v)) return null;
    if (fmtCode.includes('%')) {
      return roundTo(cell.v * 100, 2);
    }
    return roundTo(cell.v, 2);
  }

  return null;
}

function buildIndicatorMatcher(baseIndicators: KpiIndicatorRule[]) {
  return (taskText: string, formulaText: string): KpiIndicatorRule | null => {
    const t = normStr(taskText);
    const f = normStr(formulaText);
    const combined = `${t} ${f}`;

    if (combined.includes('changebatch')) {
      return baseIndicators.find((i) => i.code === 'change_batch') ?? null;
    }
    if (combined.includes('setl')) {
      return baseIndicators.find((i) => i.code === 'setl_timeliness') ?? null;
    }
    if (combined.includes('pipanc') || combined.includes('sortirrepair') || combined.includes('ncrterbit')) {
      return baseIndicators.find((i) => i.code === 'pipa_nc_sortir') ?? null;
    }
    if (combined.includes('pemanfaatansm')) {
      return baseIndicators.find((i) => i.code === 'pemanfaatan_sm') ?? null;
    }
    if (combined.includes('wipsupply') || combined.includes('supplywip')) {
      return baseIndicators.find((i) => i.code === 'wip_supply') ?? null;
    }
    if (combined.includes('pickandstage') || combined.includes('dipickdanstage')) {
      return baseIndicators.find((i) => i.code === 'pick_stage') ?? null;
    }
    if (combined.includes('actionitem')) {
      return baseIndicators.find((i) => i.code === 'action_item_ia') ?? null;
    }
    if (combined.includes('improvement')) {
      return baseIndicators.find((i) => i.code === 'improvement_init') ?? null;
    }

    for (const ind of baseIndicators) {
      const n = normStr(ind.name);
      const c = normStr(ind.code);
      if ((t && (t === n || t === c || n.includes(t) || t.includes(n))) || (f && f === normStr(ind.formula))) {
        return ind;
      }
    }
    return null;
  };
}

function buildCustomThresholdRules(
  tierSpecs: { tier: KpiThresholdRule['tier']; score: KpiThresholdRule['score']; label: string }[]
): KpiThresholdRule[] {
  return tierSpecs.map(({ tier, score, label }) => {
    const clean = label.replace(/\s+/g, ' ').trim();
    if (!clean) {
      return { tier, score, enabled: false, displayLabel: '' };
    }
    const num = parseLocaleNumber(clean.replace(/^[<>≤≥=]+\s*/, ''));
    if (num === null) {
      return { tier, score, enabled: false, displayLabel: clean };
    }
    if (clean.startsWith('>=' ) || clean.startsWith('≥')) {
      return { tier, score, enabled: true, displayLabel: clean, min: num, minInclusive: true };
    }
    if (clean.startsWith('>')) {
      return { tier, score, enabled: true, displayLabel: clean, min: num, minInclusive: false };
    }
    if (clean.startsWith('<=') || clean.startsWith('≤')) {
      return { tier, score, enabled: true, displayLabel: clean, max: num, maxInclusive: true };
    }
    if (clean.startsWith('<')) {
      return { tier, score, enabled: true, displayLabel: clean, max: num, maxInclusive: false };
    }
    if (clean.startsWith('=')) {
      return { tier, score, enabled: true, displayLabel: clean, exact: num };
    }
    return { tier, score, enabled: true, displayLabel: clean, exact: num };
  });
}

function findSheetDimensions(ws: XLSX.WorkSheet): { maxR: number; maxC: number } {
  const ref = ws['!ref'];
  if (!ref) return { maxR: 0, maxC: 0 };
  const range = XLSX.utils.decode_range(ref);
  return { maxR: range.e.r, maxC: range.e.c };
}

function isSpindoFormSheet(ws: XLSX.WorkSheet): boolean {
  const { maxR, maxC } = findSheetDimensions(ws);
  const scanR = Math.min(maxR, 30);
  const scanC = Math.min(maxC, 40);
  let hasTaskKpi = false;
  let hasPerfInd = false;
  let hasSpindoMeta = false;

  for (let r = 0; r <= scanR; r++) {
    for (let c = 0; c <= scanC; c++) {
      const txt = normStr(getMergedCellText(ws, r, c));
      if (!txt) continue;
      if (txt.includes('taskkpi') || txt.includes('kpidepartemen')) hasTaskKpi = true;
      if (txt.includes('performanceindicator')) hasPerfInd = true;
      if (txt.includes('skfmr') || txt.includes('noabsen') || txt.includes('bobot')) hasSpindoMeta = true;
    }
  }
  return hasTaskKpi || (hasPerfInd && hasSpindoMeta);
}

function parseSpindoFormSheet(
  ws: XLSX.WorkSheet,
  sheetName: string,
  baseIndicators: KpiIndicatorRule[],
  baseGradeScale: KpiGradeThreshold[],
  fallbackPeriode: number
): ParsedKpiEmployeePayload | null {
  const { maxR, maxC } = findSheetDimensions(ws);
  if (maxR < 5 || maxC < 5) return null;

  // 1. Parse metadata from top rows
  let employeeName = '';
  let absentNo = '';
  let periode = fallbackPeriode;
  let division = 'SKF - Operation';
  let department = 'Warehouse';
  let jabatan = 'Sub Sect. Head';
  let formNo = 'SKF/MR/WHT/X/02';
  let revision = '0';

  const extractAfterLabel = (r: number, labelCol: number): string => {
    for (let c = labelCol + 1; c <= Math.min(maxC, labelCol + 8); c++) {
      const raw = cleanText(getCellObj(ws, r, c)?.w ?? getCellObj(ws, r, c)?.v ?? '');
      if (!raw || raw === ':') continue;
      return raw.replace(/^:\s*/, '').trim();
    }
    return '';
  };

  let headerRow = -1;

  for (let r = 0; r <= Math.min(maxR, 28); r++) {
    for (let c = 0; c <= maxC; c++) {
      const cellTxt = cleanText(getCellObj(ws, r, c)?.w ?? getCellObj(ws, r, c)?.v ?? '');
      const n = normStr(cellTxt);
      if (!n) continue;

      if ((n.includes('taskkpi') || n === 'bobot') && headerRow === -1) {
        headerRow = r;
      }

      if (n === 'nama' && !employeeName) {
        employeeName = extractAfterLabel(r, c);
      } else if ((n === 'noabsen' || n === 'absen') && !absentNo) {
        absentNo = extractAfterLabel(r, c);
      } else if (n === 'periode') {
        const val = extractAfterLabel(r, c);
        const yrMatch = val.match(/\b(20\d{2})\b/);
        if (yrMatch) periode = parseInt(yrMatch[1], 10);
      } else if (n === 'divisi') {
        const val = extractAfterLabel(r, c);
        if (val) division = val;
      } else if (n === 'department' || n === 'departemen') {
        const val = extractAfterLabel(r, c);
        if (val) department = val;
      } else if (n.startsWith('jabatan')) {
        const inline = cellTxt.split(':')[1]?.trim();
        jabatan = inline || extractAfterLabel(r, c) || jabatan;
      } else if (n === 'noform' || n === 'noformular') {
        const val = extractAfterLabel(r, c);
        if (val) formNo = val;
      } else if (n === 'revisi') {
        const val = extractAfterLabel(r, c);
        if (val) revision = val;
      }
    }
  }

  if (headerRow === -1) return null;

  // 2. Detect table columns in headerRow .. headerRow + 3
  let noCol = -1;
  let taskCol = -1;
  let unitCol = -1;
  let formulaCol = -1;
  let bobotCol = -1;
  let targetCol = -1;
  const monthAchCols = new Map<number, number>();
  const tierHeaderCols: { tier: KpiThresholdRule['tier']; score: KpiThresholdRule['score']; col: number }[] = [];

  for (let r = headerRow; r <= Math.min(maxR, headerRow + 3); r++) {
    for (let c = 0; c <= maxC; c++) {
      const txt = cleanText(getCellObj(ws, r, c)?.w ?? getCellObj(ws, r, c)?.v ?? '');
      const n = normStr(txt);
      if (!n) continue;

      if (n === 'no' && noCol === -1) noCol = c;
      else if ((n.includes('taskkpi') || n.includes('kpidepartemen')) && taskCol === -1) taskCol = c;
      else if ((n.includes('unitofmeasure') || n === 'satuan') && unitCol === -1) unitCol = c;
      else if (n === 'formula' && formulaCol === -1) formulaCol = c;
      else if (n === 'bobot' && bobotCol === -1) bobotCol = c;
      else if (n === 'target' && targetCol === -1) targetCol = c;
      else if (n === 'poor') tierHeaderCols.push({ tier: 'Poor', score: 40, col: c });
      else if (n === 'improved') tierHeaderCols.push({ tier: 'Improved', score: 60, col: c });
      else if (n === 'optimal') tierHeaderCols.push({ tier: 'Optimal', score: 80, col: c });
      else if (n === 'verygood') tierHeaderCols.push({ tier: 'Very good', score: 100, col: c });
      else if (n === 'excellent') tierHeaderCols.push({ tier: 'Excellent', score: 120, col: c });

      const m = parseMonthIdentifier(txt);
      if (m && !monthAchCols.has(m)) {
        // Look in the next row(s) for "Ach%" column near c
        let foundAchCol = c;
        for (let sr = r + 1; sr <= Math.min(maxR, r + 2); sr++) {
          for (let sc = c; sc <= Math.min(maxC, c + 2); sc++) {
            const sub = normStr(getCellObj(ws, sr, sc)?.w ?? getCellObj(ws, sr, sc)?.v ?? '');
            if (sub.startsWith('ach')) {
              foundAchCol = sc;
              break;
            }
          }
        }
        monthAchCols.set(m, foundAchCol);
      }
    }
  }

  if (taskCol === -1 || bobotCol === -1 || monthAchCols.size === 0) {
    return null;
  }

  // Determine start row of data (skip header sub-rows like Ach%/Poin and 40/60/80/100/120)
  let dataStartRow = headerRow + 1;
  for (let r = headerRow + 1; r <= Math.min(maxR, headerRow + 4); r++) {
    const rowValues: string[] = [];
    for (let c = 0; c <= Math.min(maxC, 40); c++) {
      rowValues.push(normStr(getCellObj(ws, r, c)?.w ?? getCellObj(ws, r, c)?.v ?? ''));
    }
    const hasSubKeyword = rowValues.some((v) => v === 'ach' || v === 'poin' || v === 'poor' || v === 'verygood');
    const hasScalePair = rowValues.includes('40') && rowValues.includes('100') && rowValues.includes('120');
    if (hasSubKeyword || hasScalePair) {
      dataStartRow = r + 1;
    }
  }

  // 3. Parse indicator rows
  const matchBase = buildIndicatorMatcher(baseIndicators);
  const parsedIndicators: KpiIndicatorRule[] = [];
  const entries: KpiMonthlyEntryInput[] = [];
  const warnings: string[] = [];

  let currentNo = '';
  let currentCategory = '';
  let signOffStartRow = maxR + 1;

  for (let r = dataStartRow; r <= maxR; r++) {
    const noVal = noCol >= 0 ? cleanText(getMergedCellText(ws, r, noCol)) : '';
    const taskVal = cleanText(getCellObj(ws, r, taskCol)?.w ?? getCellObj(ws, r, taskCol)?.v ?? '');
    const mergedTaskVal = cleanText(getMergedCellText(ws, r, taskCol));
    const unitVal = unitCol >= 0 ? cleanText(getCellObj(ws, r, unitCol)?.w ?? getCellObj(ws, r, unitCol)?.v ?? '') : '%';
    const formulaVal = formulaCol >= 0 ? cleanText(getCellObj(ws, r, formulaCol)?.w ?? getCellObj(ws, r, formulaCol)?.v ?? '') : '';
    const bobotNum = parsePercentCell(getCellObj(ws, r, bobotCol));

    const rowMarker = normStr(taskVal || noVal);
    if (
      rowMarker === 'point' ||
      rowMarker === 'total' ||
      rowMarker.startsWith('jabatan') ||
      rowMarker.includes('dibuatoleh') ||
      rowMarker.includes('diperiksaoleh')
    ) {
      signOffStartRow = r;
      break;
    }

    if (noVal && noVal.toLowerCase() !== 'point') {
      currentNo = noVal;
    }

    // Total 100% summary row at bottom of table
    if (!formulaVal && bobotNum !== null && Math.abs(bobotNum - 100) < 0.01) {
      signOffStartRow = r + 1;
      break;
    }

    // Category header row (e.g. "Stock Accuracy", "Productivity Outbound") without weight
    if (taskVal && (bobotNum === null || bobotNum === 0)) {
      currentCategory = taskVal;
      continue;
    }

    // Actual scored KPI row
    if (bobotNum !== null && bobotNum > 0) {
      if (mergedTaskVal && (!formulaVal || mergedTaskVal !== currentCategory)) {
        // When a group spans 2 rows (e.g. "Material Quality and Utilization Rate"), mergedTaskVal holds the category
        if (!currentCategory || taskVal) {
          currentCategory = mergedTaskVal || currentCategory;
        }
      }

      const targetNum = targetCol >= 0 ? parsePercentCell(getCellObj(ws, r, targetCol)) : 100;
      const matched = matchBase(taskVal || mergedTaskVal, formulaVal);

      let indicator: KpiIndicatorRule;
      if (matched) {
        indicator = {
          ...matched,
          weight: bobotNum,
          target: targetNum ?? matched.target,
          formula: formulaVal || matched.formula,
        };
      } else {
        const displayName = taskVal || mergedTaskVal || `Indikator ${parsedIndicators.length + 1}`;
        const tierSpecs = tierHeaderCols.map((th) => {
          const opText = cleanText(getCellObj(ws, r, th.col)?.w ?? getCellObj(ws, r, th.col)?.v ?? '');
          const valText = cleanText(getCellObj(ws, r, th.col + 1)?.w ?? getCellObj(ws, r, th.col + 1)?.v ?? '');
          return {
            tier: th.tier,
            score: th.score,
            label: `${opText} ${valText}`.trim(),
          };
        });
        indicator = {
          code: slugifyIndicatorCode(displayName, parsedIndicators.length),
          no: currentNo || String(parsedIndicators.length + 1),
          category: currentCategory || displayName,
          name: displayName,
          unit: unitVal || '%',
          formula: formulaVal || displayName,
          numeratorLabel: 'Aktual / Pembilang',
          denominatorLabel: 'Total / Penyebut',
          weight: bobotNum,
          target: targetNum ?? 100,
          direction: (targetNum ?? 100) === 0 ? 'lower_better' : 'higher_better',
          thresholds: buildCustomThresholdRules(tierSpecs),
        };
      }

      // Ensure unique indicator code in this sheet
      if (parsedIndicators.some((p) => p.code === indicator.code)) {
        indicator = { ...indicator, code: `${indicator.code}_${parsedIndicators.length + 1}` };
      }

      parsedIndicators.push(indicator);

      // Extract monthly Ach% values
      for (const [month, achCol] of monthAchCols.entries()) {
        const cell = getCellObj(ws, r, achCol);
        const ach = parsePercentCell(cell);
        if (ach !== null) {
          entries.push({
            indicatorCode: indicator.code,
            month,
            achievementPct: ach,
          });
        }
      }
    }
  }

  if (parsedIndicators.length === 0) {
    return null;
  }

  // 4. Parse sign-off footer if present
  const signOff = normalizeKpiSignOff(null);
  const partyMap: { key: keyof Required<KpiSignOffConfig>; match: string }[] = [
    { key: 'dibuat', match: 'dibuatoleh' },
    { key: 'diperiksa', match: 'diperiksaoleh' },
    { key: 'disetujui', match: 'disetujuioleh' },
    { key: 'diketahui', match: 'diketahuioleh' },
    { key: 'diterima', match: 'diterimaoleh' },
  ];

  const readSignOffCol = (colIdx: number, startRow: number): { name?: string; title?: string } | null => {
    const foundTexts: string[] = [];
    for (let sr = startRow + 1; sr <= Math.min(maxR, startRow + 7); sr++) {
      const lineTxt = cleanText(getCellObj(ws, sr, colIdx)?.w ?? getCellObj(ws, sr, colIdx)?.v ?? '');
      if (lineTxt && !normStr(lineTxt).includes('oleh')) {
        foundTexts.push(lineTxt);
      }
    }
    if (foundTexts.length >= 2) {
      return { name: foundTexts[0], title: foundTexts[1] };
    }
    if (foundTexts.length === 1) {
      if (foundTexts[0].toUpperCase().includes('HEAD') || foundTexts[0].toUpperCase().includes('REPRESENTATIVE')) {
        return { title: foundTexts[0] };
      }
      return { name: foundTexts[0] };
    }
    return null;
  };

  for (let r = signOffStartRow; r <= maxR; r++) {
    for (let c = 0; c <= maxC; c++) {
      const n = normStr(getCellObj(ws, r, c)?.w ?? getCellObj(ws, r, c)?.v ?? '');
      if (!n) continue;
      for (const pm of partyMap) {
        if (n.includes(pm.match)) {
          const first = readSignOffCol(c, r);
          if (first?.name) signOff[pm.key].name = first.name;
          if (first?.title) signOff[pm.key].title = first.title;

          if (pm.key === 'diperiksa') {
            for (let sc = c + 1; sc <= Math.min(maxC, c + 4); sc++) {
              const hdrTxt = normStr(getCellObj(ws, r, sc)?.w ?? getCellObj(ws, r, sc)?.v ?? '');
              if (hdrTxt && hdrTxt.includes('oleh') && !hdrTxt.includes('diperiksa')) break;
              const second = readSignOffCol(sc, r);
              if (second) {
                if (second.name) signOff.diperiksa2.name = second.name;
                if (second.title) signOff.diperiksa2.title = second.title;
                break;
              }
            }
          }
        }
      }
    }
  }

  const finalName = employeeName || sheetName.replace(/^Sheet\d+$/i, '').trim() || 'Karyawan Warehouse';

  if (entries.length === 0) {
    warnings.push(`Sheet "${sheetName}" terbaca sebagai form KPI, tetapi belum ada nilai Ach% bulanan yang terisi.`);
  }

  return {
    employeeName: finalName,
    absentNo: absentNo || '',
    periode,
    division,
    department,
    jabatan,
    formNo,
    revision,
    sourceType: 'spindo_form',
    indicators: parsedIndicators,
    gradeScale: baseGradeScale,
    signOff,
    entries,
    warnings,
    sheetName,
  };
}

function findHeaderCol(headers: string[], candidates: string[]): number {
  const normHeaders = headers.map((h) => normStr(h));
  for (const cand of candidates) {
    const idx = normHeaders.findIndex((h) => h === cand || h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseRawDataWorkbook(
  wb: XLSX.WorkBook,
  baseIndicators: KpiIndicatorRule[],
  baseGradeScale: KpiGradeThreshold[],
  fallbackPeriode: number
): ParsedKpiWorkbookResult {
  const warnings: string[] = [];
  const metaByKey = new Map<
    string,
    {
      employeeName: string;
      absentNo: string;
      periode: number;
      division: string;
      department: string;
      jabatan: string;
      gudangId?: number | null;
      signOff: KpiSignOffConfig;
    }
  >();

  // 1. Check optional "Identitas" sheet
  const identSheetName = wb.SheetNames.find((s) => normStr(s).includes('identitas') || normStr(s).includes('karyawan'));
  if (identSheetName) {
    const ws = wb.Sheets[identSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
    for (const row of rows) {
      const keys = Object.keys(row);
      const getVal = (cands: string[]) => {
        const k = keys.find((key) => cands.some((c) => normStr(key).includes(c)));
        return k ? cleanText(row[k]) : '';
      };
      const name = getVal(['nama', 'employeename']);
      const absentNo = getVal(['noabsen', 'absen', 'nik']);
      if (!name && !absentNo) continue;
      const periodeRaw = parseInt(getVal(['periode', 'tahun', 'year']), 10);
      const periode = Number.isFinite(periodeRaw) && periodeRaw >= 2020 ? periodeRaw : fallbackPeriode;
      const gudangRaw = parseInt(getVal(['gudang']), 10);
      const key = `${normStr(absentNo || name)}:${periode}`;
      metaByKey.set(key, {
        employeeName: name || absentNo,
        absentNo,
        periode,
        division: getVal(['divisi', 'division']) || 'SKF - Operation',
        department: getVal(['department', 'departemen']) || 'Warehouse',
        jabatan: getVal(['jabatan', 'position']) || 'Sub Sect. Head',
        gudangId: Number.isFinite(gudangRaw) && gudangRaw >= 1 && gudangRaw <= 14 ? gudangRaw : null,
        signOff: normalizeKpiSignOff({
          dibuat: { label: 'Dibuat Oleh', name: getVal(['dibuatnama']) || DEFAULT_KPI_SIGNOFF.dibuat.name, title: getVal(['dibuatjabatan']) || DEFAULT_KPI_SIGNOFF.dibuat.title },
          diperiksa: { label: 'Diperiksa Oleh', name: getVal(['diperiksanama']) || DEFAULT_KPI_SIGNOFF.diperiksa.name, title: getVal(['diperiksajabatan']) || DEFAULT_KPI_SIGNOFF.diperiksa.title },
          diperiksa2: { label: 'Diperiksa Oleh', name: getVal(['diperiksa2nama']) || DEFAULT_KPI_SIGNOFF.diperiksa2!.name, title: getVal(['diperiksa2jabatan']) || DEFAULT_KPI_SIGNOFF.diperiksa2!.title },
          disetujui: { label: 'Disetujui Oleh', name: getVal(['disetujuinama']) || DEFAULT_KPI_SIGNOFF.disetujui.name, title: getVal(['disetujuijabatan']) || DEFAULT_KPI_SIGNOFF.disetujui.title },
          diketahui: { label: 'Diketahui Oleh', name: getVal(['diketahuinama']) || DEFAULT_KPI_SIGNOFF.diketahui.name, title: getVal(['diketahuijabatan']) || DEFAULT_KPI_SIGNOFF.diketahui.title },
          diterima: { label: 'Diterima Oleh', name: getVal(['diterimanama']) || name, title: getVal(['diterimajabatan']) || DEFAULT_KPI_SIGNOFF.diterima.title },
        }),
      });
    }
  }

  // 2. Pick data sheet ("Data_Mentah" or first non-identitas sheet)
  const dataSheetName =
    wb.SheetNames.find((s) => normStr(s).includes('datamentah') || normStr(s).includes('raw')) ??
    wb.SheetNames.find((s) => s !== identSheetName) ??
    wb.SheetNames[0];

  const ws = wb.Sheets[dataSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (matrix.length < 2) {
    return { format: 'raw_data', employees: [], warnings: ['File Data Mentah kosong atau tidak memiliki baris data.'] };
  }

  // Find header row
  let headerIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const rowNorm = matrix[i].map((c) => normStr(c));
    if (
      rowNorm.some((v) => v.includes('bulan') || v === 'month') &&
      rowNorm.some((v) => v.includes('indikator') || v.includes('pembilang') || v.includes('changebatch') || v.includes('setl'))
    ) {
      headerIdx = i;
      break;
    }
  }

  const headers = matrix[headerIdx].map((h) => cleanText(h));
  const nameCol = findHeaderCol(headers, ['namakaryawan', 'nama', 'employeename']);
  const absentCol = findHeaderCol(headers, ['noabsen', 'absen', 'nik']);
  const tahunCol = findHeaderCol(headers, ['tahun', 'periode', 'year']);
  const bulanCol = findHeaderCol(headers, ['bulan', 'month', 'bln']);
  const deptCol = findHeaderCol(headers, ['department', 'departemen']);
  const divCol = findHeaderCol(headers, ['divisi', 'division']);
  const jabCol = findHeaderCol(headers, ['jabatan', 'position']);

  const codeCol = findHeaderCol(headers, ['kodeindikator', 'indicatorcode', 'kode']);
  const indNameCol = findHeaderCol(headers, ['namaindikator', 'indikator', 'indicator']);
  const numCol = findHeaderCol(headers, ['pembilang', 'numerator', 'aktual', 'realisasi', 'selesai', 'dieksekusi']);
  const denCol = findHeaderCol(headers, ['penyebut', 'denominator', 'total', 'rencana', 'targetqty']);
  const directPctCol = findHeaderCol(headers, ['nilailangsung', 'ach', 'pencapaian', 'persen']);
  const notesCol = findHeaderCol(headers, ['catatan', 'notes', 'keterangan']);

  if (bulanCol === -1) {
    return {
      format: 'raw_data',
      employees: [],
      warnings: ['Kolom "Bulan" tidak ditemukan pada sheet data mentah.'],
    };
  }

  const matchInd = buildIndicatorMatcher(baseIndicators);
  const employeeGroups = new Map<string, ParsedKpiEmployeePayload>();

  const getOrCreateEmp = (
    empName: string,
    absentNo: string,
    periode: number,
    division?: string,
    department?: string,
    jabatan?: string
  ): ParsedKpiEmployeePayload => {
    const fallbackMeta = Array.from(metaByKey.values())[0];
    const resolvedName = empName || fallbackMeta?.employeeName || 'Karyawan Warehouse';
    const resolvedAbsent = absentNo || fallbackMeta?.absentNo || '';
    const key = `${normStr(resolvedAbsent || resolvedName)}:${periode}`;
    const meta = metaByKey.get(key) ?? fallbackMeta;

    let group = employeeGroups.get(key);
    if (!group) {
      group = {
        employeeName: meta?.employeeName || resolvedName,
        absentNo: meta?.absentNo || resolvedAbsent,
        periode,
        division: division || meta?.division || 'SKF - Operation',
        department: department || meta?.department || 'Warehouse',
        jabatan: jabatan || meta?.jabatan || 'Sub Sect. Head',
        formNo: 'SKF/MR/WHT/X/02',
        revision: '0',
        gudangId: meta?.gudangId ?? null,
        sourceType: 'raw_data',
        indicators: baseIndicators,
        gradeScale: baseGradeScale,
        signOff: meta?.signOff ?? { ...DEFAULT_KPI_SIGNOFF, diterima: { ...DEFAULT_KPI_SIGNOFF.diterima, name: resolvedName } },
        entries: [],
        warnings: [],
        sheetName: dataSheetName,
      };
      employeeGroups.set(key, group);
    }
    return group;
  };

  const isTallFormat = codeCol !== -1 || indNameCol !== -1;

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((c) => cleanText(c) === '')) continue;

    const month = parseMonthIdentifier(row[bulanCol]);
    if (!month) {
      warnings.push(`Baris ${r + 1}: nilai bulan "${cleanText(row[bulanCol])}" tidak dikenali, dilewati.`);
      continue;
    }

    const empName = nameCol >= 0 ? cleanText(row[nameCol]) : '';
    const absentNo = absentCol >= 0 ? cleanText(row[absentCol]) : '';
    const yr = tahunCol >= 0 ? parseInt(cleanText(row[tahunCol]), 10) : fallbackPeriode;
    const periode = Number.isFinite(yr) && yr >= 2020 ? yr : fallbackPeriode;
    const division = divCol >= 0 ? cleanText(row[divCol]) : '';
    const department = deptCol >= 0 ? cleanText(row[deptCol]) : '';
    const jabatan = jabCol >= 0 ? cleanText(row[jabCol]) : '';

    const emp = getOrCreateEmp(empName, absentNo, periode, division, department, jabatan);

    if (isTallFormat) {
      const codeStr = codeCol >= 0 ? cleanText(row[codeCol]) : '';
      const indNameStr = indNameCol >= 0 ? cleanText(row[indNameCol]) : '';
      const matched =
        baseIndicators.find((i) => normStr(i.code) === normStr(codeStr)) ??
        matchInd(indNameStr || codeStr, '');

      if (!matched) {
        if (codeStr || indNameStr) {
          warnings.push(`Baris ${r + 1}: indikator "${codeStr || indNameStr}" tidak cocok dengan master indikator.`);
        }
        continue;
      }

      const numerator = numCol >= 0 ? parseLocaleNumber(row[numCol]) : null;
      const denominator = denCol >= 0 ? parseLocaleNumber(row[denCol]) : null;
      const directPct = directPctCol >= 0 ? parseLocaleNumber(row[directPctCol]) : null;
      const notes = notesCol >= 0 ? cleanText(row[notesCol]) || null : null;

      if (numerator === null && denominator === null && directPct === null) {
        continue;
      }

      emp.entries.push({
        indicatorCode: matched.code,
        month,
        numerator,
        denominator,
        achievementPct: directPct,
        notes,
      });
    } else {
      // Wide format fallback: look for columns matching each indicator
      for (const ind of baseIndicators) {
        const cNorm = normStr(ind.code);
        const nNorm = normStr(ind.name);
        const colIdx = headers.findIndex((h) => {
          const hn = normStr(h);
          return hn === cNorm || hn === nNorm || hn.includes(cNorm) || (nNorm.length >= 8 && hn.includes(nNorm.slice(0, 12)));
        });
        if (colIdx !== -1) {
          const val = parseLocaleNumber(row[colIdx]);
          if (val !== null) {
            emp.entries.push({
              indicatorCode: ind.code,
              month,
              achievementPct: val,
            });
          }
        }
      }
    }
  }

  return {
    format: 'raw_data',
    employees: Array.from(employeeGroups.values()),
    warnings,
  };
}

/**
 * Auto-detect and parse an uploaded Excel/CSV KPI file.
 */
export function parseKpiWorkbook(
  buffer: Buffer,
  options?: {
    baseIndicators?: KpiIndicatorRule[];
    baseGradeScale?: KpiGradeThreshold[];
    fallbackPeriode?: number;
  }
): ParsedKpiWorkbookResult {
  const wb = XLSX.read(buffer, { type: 'buffer', cellNF: true, cellText: true });
  const baseIndicators = options?.baseIndicators?.length ? options.baseIndicators : DEFAULT_KPI_INDICATORS;
  const baseGradeScale = options?.baseGradeScale?.length ? options.baseGradeScale : DEFAULT_KPI_GRADE_SCALE;
  const fallbackPeriode = options?.fallbackPeriode ?? new Date().getFullYear();

  // Check if any sheet matches SPINDO form layout
  const spindoSheets = wb.SheetNames.filter((name) => isSpindoFormSheet(wb.Sheets[name]));

  if (spindoSheets.length > 0) {
    const employees: ParsedKpiEmployeePayload[] = [];
    const warnings: string[] = [];

    for (const sName of spindoSheets) {
      const parsed = parseSpindoFormSheet(
        wb.Sheets[sName],
        sName,
        baseIndicators,
        baseGradeScale,
        fallbackPeriode
      );
      if (parsed) {
        employees.push(parsed);
        warnings.push(...parsed.warnings);
      }
    }

    if (employees.length > 0) {
      return { format: 'spindo_form', employees, warnings };
    }
  }

  return parseRawDataWorkbook(wb, baseIndicators, baseGradeScale, fallbackPeriode);
}

/**
 * Build a downloadable Excel template in official SPINDO SKF/MR/WHT/X/02 layout
 * (used both for empty template download and evaluated KPI export).
 */
export interface SpindoFormWorkbookParams {
  employeeName?: string;
  absentNo?: string;
  periode?: number;
  division?: string;
  department?: string;
  jabatan?: string;
  formNo?: string;
  revision?: string;
  indicators?: KpiIndicatorRule[];
  gradeScale?: KpiGradeThreshold[];
  signOff?: KpiSignOffConfig;
  entries?: KpiMonthlyEntryInput[];
}

function buildSpindoFormWorksheet(params?: SpindoFormWorkbookParams): {
  ws: XLSX.WorkSheet;
  employeeName: string;
  absentNo: string;
  periode: number;
  jabatan: string;
  department: string;
  summary: ReturnType<typeof computeAssessmentSummary>;
} {
  const employeeName = params?.employeeName ?? 'NAMA KARYAWAN';
  const absentNo = params?.absentNo ?? 'KA 000';
  const periode = params?.periode ?? new Date().getFullYear();
  const division = params?.division ?? 'SKF - Operation';
  const department = params?.department ?? 'Warehouse';
  const jabatan = params?.jabatan ?? 'Sub Sect. Head';
  const formNo = params?.formNo ?? 'SKF/MR/WHT/X/02';
  const revision = params?.revision ?? '0';
  const indicators = params?.indicators?.length ? params.indicators : DEFAULT_KPI_INDICATORS;
  const gradeScale = params?.gradeScale?.length ? params.gradeScale : DEFAULT_KPI_GRADE_SCALE;
  const signOff = normalizeKpiSignOff(params?.signOff ?? DEFAULT_KPI_SIGNOFF);

  const computedEntries: KpiComputedEntry[] = [];
  const rawEntryMap = new Map<string, KpiMonthlyEntryInput>();
  for (const e of params?.entries ?? []) {
    rawEntryMap.set(`${e.indicatorCode}:${e.month}`, e);
  }
  for (const ind of indicators) {
    for (let m = 1; m <= 12; m++) {
      const inp = rawEntryMap.get(`${ind.code}:${m}`);
      if (inp) {
        computedEntries.push(evaluateKpiEntry(inp, ind));
      }
    }
  }

  const summary = computeAssessmentSummary(indicators, computedEntries, gradeScale);
  const entryMap = new Map<string, KpiComputedEntry>();
  for (const ce of computedEntries) {
    entryMap.set(`${ce.indicatorCode}:${ce.month}`, ce);
  }

  // Columns:
  // 0: No | 1: TASK - KPI DEPARTEMEN | 2: Satuan | 3: Formula | 4: Bobot | 5: Target
  // 6..10: Poor, Improved, Optimal, Very good, Excellent
  // 11..34: Jan..Des (each 2 cols: Ach%, Poin)
  // 35: Rata2 Pencapaian | 36: Poin
  const aoa: (string | number | null)[][] = [];
  const merges: XLSX.Range[] = [];

  aoa.push(['PT STEEL PIPE INDUSTRY OF INDONESIA, Tbk (SPINDO)', ...Array(32).fill(null), 'No Form', `: ${formNo}`, null, null]);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 32 } });
  aoa.push([null, ...Array(32).fill(null), 'Revisi', `: ${revision}`, null, null]);
  aoa.push([`KPI - ${department.toUpperCase()} DEPT ${periode}`, ...Array(32).fill(null), 'Halaman', ': 1/1', null, null]);
  merges.push({ s: { r: 2, c: 0 }, e: { r: 2, c: 32 } });

  aoa.push(['Nama', `: ${employeeName}`, null, null, null, null, `Jabatan : ${jabatan}`]);
  aoa.push(['No. Absen', `: ${absentNo}`]);
  aoa.push(['Periode', `: ${periode}`]);
  aoa.push(['Divisi', `: ${division}`]);
  aoa.push(['Department', `: ${department}`]);

  const headerRow1Idx = aoa.length;
  const header1: (string | number | null)[] = [
    'No',
    'TASK - KPI DEPARTEMEN',
    'Unit of Measure (Satuan)',
    'Formula',
    'Bobot',
    'Target',
    'PERFORMANCE INDICATOR',
    null,
    null,
    null,
    null,
    ...KPI_MONTHS.flatMap((m) => [m, null]),
    'Rata2 Pencapaian',
    'Poin',
  ];
  aoa.push(header1);

  const header2: (string | number | null)[] = [
    null,
    null,
    null,
    null,
    null,
    null,
    'Poor',
    'Improved',
    'Optimal',
    'Very good',
    'Excellent',
    ...KPI_MONTHS.flatMap(() => ['Ach%', 'Poin']),
    null,
    null,
  ];
  aoa.push(header2);

  const header3: (string | number | null)[] = [
    null,
    null,
    null,
    null,
    null,
    null,
    40,
    60,
    80,
    100,
    120,
    ...Array(24).fill(null),
    null,
    null,
  ];
  aoa.push(header3);

  // Merge vertical headers & month headers
  for (let c = 0; c <= 5; c++) {
    merges.push({ s: { r: headerRow1Idx, c }, e: { r: headerRow1Idx + 2, c } });
  }
  merges.push({ s: { r: headerRow1Idx, c: 6 }, e: { r: headerRow1Idx, c: 10 } });
  for (let m = 0; m < 12; m++) {
    const startCol = 11 + m * 2;
    merges.push({ s: { r: headerRow1Idx, c: startCol }, e: { r: headerRow1Idx, c: startCol + 1 } });
    merges.push({ s: { r: headerRow1Idx + 1, c: startCol }, e: { r: headerRow1Idx + 2, c: startCol } });
    merges.push({ s: { r: headerRow1Idx + 1, c: startCol + 1 }, e: { r: headerRow1Idx + 2, c: startCol + 1 } });
  }
  merges.push({ s: { r: headerRow1Idx, c: 35 }, e: { r: headerRow1Idx + 2, c: 35 } });
  merges.push({ s: { r: headerRow1Idx, c: 36 }, e: { r: headerRow1Idx + 2, c: 36 } });

  // Body rows grouped by category
  let lastCategory = '';
  let lastNo = '';
  for (const ind of indicators) {
    if (ind.category !== lastCategory && ind.category !== ind.name) {
      aoa.push([ind.no !== lastNo ? ind.no : null, ind.category]);
      lastCategory = ind.category;
      lastNo = ind.no;
    }

    const row: (string | number | null)[] = [
      ind.no !== lastNo ? ind.no : null,
      ind.name,
      ind.unit,
      ind.formula,
      `${ind.weight}%`,
      `${ind.target}%`,
      ...(['Poor', 'Improved', 'Optimal', 'Very good', 'Excellent'] as const).map((t) => {
        const rule = ind.thresholds.find((r) => r.tier === t);
        return rule?.enabled ? rule.displayLabel : '';
      }),
    ];
    lastNo = ind.no;

    for (let m = 1; m <= 12; m++) {
      const e = entryMap.get(`${ind.code}:${m}`);
      if (e && e.achievementPct !== null) {
        row.push(`${e.achievementPct}%`, e.points ?? 0);
      } else {
        row.push(null, null);
      }
    }

    const agg = summary.indicatorAggregates[ind.code];
    row.push(
      agg?.avgAchPct !== null && agg?.avgAchPct !== undefined ? `${agg.avgAchPct}%` : null,
      agg?.avgPoints ?? null
    );
    aoa.push(row);
  }

  // Summary Total & Grade row
  const totalWeight = indicators.reduce((acc, i) => acc + i.weight, 0);
  const totalRow: (string | number | null)[] = [
    null,
    'TOTAL',
    null,
    null,
    `${totalWeight}%`,
    null,
    null,
    null,
    null,
    null,
    null,
    ...summary.monthlySummary.flatMap((ms) => [ms.grade ?? null, ms.totalPoints ?? null]),
    summary.activeMonths > 0 ? summary.finalGrade : null,
    summary.activeMonths > 0 ? summary.avgScore : null,
  ];
  aoa.push(totalRow);

  aoa.push([]);
  const signOffHeaderRowIdx = aoa.length;
  aoa.push([
    'Skala Grade:',
    'A >= 85 | B+ >= 80 | B >= 75 | C+ >= 70 | C >= 65 | D >= 60 | E < 60',
    null,
    formatSignOffLabel(signOff.dibuat.label),
    null,
    formatSignOffLabel(signOff.diperiksa.label),
    null,
    null,
    null,
    formatSignOffLabel(signOff.disetujui.label),
    null,
    formatSignOffLabel(signOff.diketahui.label),
    null,
    formatSignOffLabel(signOff.diterima.label),
  ]);
  merges.push({ s: { r: signOffHeaderRowIdx, c: 5 }, e: { r: signOffHeaderRowIdx, c: 8 } });
  aoa.push([
    null,
    null,
    null,
    signOff.dibuat.name,
    null,
    signOff.diperiksa.name,
    null,
    signOff.diperiksa2.name,
    null,
    signOff.disetujui.name,
    null,
    signOff.diketahui.name,
    null,
    signOff.diterima.name,
  ]);
  aoa.push([
    null,
    null,
    null,
    signOff.dibuat.title,
    null,
    signOff.diperiksa.title,
    null,
    signOff.diperiksa2.title,
    null,
    signOff.disetujui.title,
    null,
    signOff.diketahui.title,
    null,
    signOff.diterima.title,
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = merges;

  // Format percentage cells as native Excel percentages so re-opening in Excel works cleanly
  const pctCols = [4, 5, ...Array.from({ length: 12 }, (_, m) => 11 + m * 2), 35];
  const bodyEndRow = headerRow1Idx + 3 + indicators.length + 10;
  for (let r = headerRow1Idx + 3; r <= bodyEndRow; r++) {
    for (const c of pctCols) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as XLSX.CellObject | undefined;
      if (cell && typeof cell.v === 'string' && cell.v.trim().endsWith('%')) {
        const parsed = parseLocaleNumber(cell.v);
        if (parsed !== null) {
          cell.t = 'n';
          cell.v = parsed / 100;
          cell.z = Number.isInteger(parsed) ? '0%' : '0.00%';
          delete cell.w;
        }
      }
    }
  }
  ws['!cols'] = [
    { wch: 5 },
    { wch: 34 },
    { wch: 10 },
    { wch: 48 },
    { wch: 9 },
    { wch: 9 },
    { wch: 11 },
    { wch: 11 },
    { wch: 11 },
    { wch: 11 },
    { wch: 11 },
    ...Array(24).fill({ wch: 8 }),
    { wch: 14 },
    { wch: 10 },
  ];

  return { ws, employeeName, absentNo, periode, jabatan, department, summary };
}

function makeUniqueSheetName(raw: string, used: Set<string>): string {
  const base = (raw.replace(/[\\/*?:[\]]/g, '').trim() || 'KPI_Form').slice(0, 27);
  let candidate = base;
  let seq = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${seq}`;
    candidate = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    seq += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildSpindoFormWorkbookBuffer(params?: SpindoFormWorkbookParams): Buffer {
  const { ws, employeeName } = buildSpindoFormWorksheet(params);
  const wb = XLSX.utils.book_new();
  const safeSheet = employeeName.replace(/[\\/*?:[\]]/g, '').slice(0, 28) || 'KPI_Form';
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/**
 * Build a single multi-sheet Excel workbook containing a summary sheet ("Rekap KPI")
 * followed by one full SPINDO KPI form sheet per employee.
 */
export function buildAllSpindoFormsWorkbookBuffer(items: SpindoFormWorkbookParams[]): Buffer {
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>(['rekap kpi']);

  const built = items.map((item) => buildSpindoFormWorksheet(item));

  const rekapAoa: (string | number | null)[][] = [
    ['REKAP PENILAIAN KPI DEPARTEMEN WAREHOUSE (PT SPINDO Tbk)'],
    [],
    [
      'No',
      'Nama Karyawan',
      'No. Absen',
      'Jabatan',
      'Department',
      'Periode',
      'Bulan Aktif',
      'Rata-rata Skor',
      'Grade',
    ],
    ...built.map((b, idx) => [
      idx + 1,
      b.employeeName,
      b.absentNo || '-',
      b.jabatan,
      b.department,
      b.periode,
      b.summary.activeMonths,
      b.summary.activeMonths > 0 ? b.summary.avgScore : null,
      b.summary.activeMonths > 0 ? b.summary.finalGrade : '-',
    ]),
  ];
  const rekapWs = XLSX.utils.aoa_to_sheet(rekapAoa);
  rekapWs['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }];
  rekapWs['!cols'] = [
    { wch: 5 },
    { wch: 28 },
    { wch: 12 },
    { wch: 20 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
    { wch: 15 },
    { wch: 10 },
  ];
  XLSX.utils.book_append_sheet(wb, rekapWs, 'Rekap KPI');

  for (const b of built) {
    const label = b.absentNo ? `${b.employeeName}_${b.absentNo}` : b.employeeName;
    const sheetName = makeUniqueSheetName(label, usedSheetNames);
    XLSX.utils.book_append_sheet(wb, b.ws, sheetName);
  }

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/**
 * Build a downloadable Raw Data Excel template ("Identitas" + "Data_Mentah").
 */
export function buildRawTemplateWorkbookBuffer(indicators: KpiIndicatorRule[] = DEFAULT_KPI_INDICATORS): Buffer {
  const wb = XLSX.utils.book_new();

  const identAoa = [
    ['Nama', 'No_Absen', 'Jabatan', 'Divisi', 'Department', 'Tahun'],
    ['MULYONO', 'KA 017', 'Sub Sect. Head', 'SKF - Operation', 'Warehouse', new Date().getFullYear()],
  ];
  const identWs = XLSX.utils.aoa_to_sheet(identAoa);
  identWs['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 20 }, { wch: 18 }, { wch: 16 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, identWs, 'Identitas');

  const dataAoa: (string | number | null)[][] = [
    [
      'No_Absen',
      'Nama',
      'Tahun',
      'Bulan',
      'Kode_Indikator',
      'Nama_Indikator',
      'Pembilang',
      'Penyebut',
      'Nilai_Langsung_Pct',
      'Catatan',
    ],
  ];

  const sampleMonth = 'Januari';
  const year = new Date().getFullYear();
  for (const ind of indicators) {
    dataAoa.push([
      'KA 017',
      'MULYONO',
      year,
      sampleMonth,
      ind.code,
      ind.name,
      ind.code === 'change_batch' ? 0 : 98,
      ind.code === 'change_batch' ? 100 : 100,
      null,
      `Isi Pembilang (${ind.numeratorLabel}) & Penyebut (${ind.denominatorLabel}), atau isi Nilai_Langsung_Pct`,
    ]);
  }

  const dataWs = XLSX.utils.aoa_to_sheet(dataAoa);
  dataWs['!cols'] = [
    { wch: 12 },
    { wch: 20 },
    { wch: 8 },
    { wch: 12 },
    { wch: 20 },
    { wch: 36 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 44 },
  ];
  XLSX.utils.book_append_sheet(wb, dataWs, 'Data_Mentah');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
