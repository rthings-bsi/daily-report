import { jsPDF } from 'jspdf';
import {
  computeAssessmentSummary,
  DEFAULT_KPI_GRADE_SCALE,
  evaluateTierForAchievement,
  formatSignOffLabel,
  getOrderedGradeScaleRows,
  KPI_GRADE_RGB,
  KPI_MONTHS,
  KPI_TIER_LIST,
  normalizeKpiSignOff,
  type KpiComputedEntry,
  type KpiGrade,
  type KpiGradeThreshold,
  type KpiIndicatorRule,
  type KpiSignOffConfig,
  type KpiTierName,
} from '@/lib/kpi';

export interface KpiPdfAssessmentInput {
  employeeName: string;
  absentNo: string;
  periode: number | string;
  division: string;
  department: string;
  jabatan: string;
  formNo: string;
  revision: number | string;
  indicators: KpiIndicatorRule[];
  gradeScale?: KpiGradeThreshold[];
  signOff: KpiSignOffConfig;
  entries: KpiComputedEntry[];
}

export interface GenerateKpiPdfOptions {
  logoDataUrl?: string | null;
  autoPrint?: boolean;
}

type Rgb = readonly [number, number, number];

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN_X = 5;
const MARGIN_TOP = 5;
const MARGIN_BOTTOM = 5;
const USABLE_W = PAGE_W - MARGIN_X * 2; // 287 mm
const FOOTER_RESERVE_H = 26;
const FOOTER_GAP = 3;
const MAX_TABLE_BOTTOM_Y = PAGE_H - MARGIN_BOTTOM - FOOTER_RESERVE_H - FOOTER_GAP; // 176 mm

const COL = {
  no: 5.0,
  task: 29.5,
  unit: 7.5,
  formula: 34.5,
  bobot: 7.2,
  target: 7.2,
  tier: 10.2, // x5 = 51.0 mm
  mAch: 6.5, // per month (+33% wider for 2-decimal percentages)
  mPts: 4.2, // per month -> 10.7 * 12 = 128.4 mm
  avgAch: 10.2,
  avgPts: 6.5,
} as const;

const X_LEFT_START = MARGIN_X;
const X_TIERS_START =
  X_LEFT_START + COL.no + COL.task + COL.unit + COL.formula + COL.bobot + COL.target; // 95.9
const X_MONTHS_START = X_TIERS_START + COL.tier * 5; // 146.9
const X_AVG_START = X_MONTHS_START + (COL.mAch + COL.mPts) * 12; // 275.3
const X_TABLE_END = X_AVG_START + COL.avgAch + COL.avgPts; // 292.0 (exact MARGIN_X + USABLE_W)

const COLOR_BLACK: Rgb = [0, 0, 0];
const COLOR_RED: Rgb = [192, 0, 0];
const COLOR_HIGHLIGHT_CREAM: Rgb = [255, 238, 186]; // visible warm highlight (#FFEEBA / #FFF2CC tone)
const COLOR_CATEGORY_GREEN: Rgb = [226, 239, 218]; // #E2EFDA
const COLOR_BORDER: Rgb = [35, 35, 35];

const TIER_HEADER_COLORS: Record<KpiTierName, Rgb> = {
  Poor: [244, 176, 132], // #F4B084
  Improved: [255, 255, 0], // #FFFF00
  Optimal: [142, 169, 219], // #8EA9DB
  'Very good': [169, 208, 142], // #A9D08E
  Excellent: [0, 176, 240], // #00B0F0
};

let cachedLogoPromise: Promise<string | null> | null = null;

/** Normalizes Unicode symbols so jsPDF built-in Helvetica (WinAnsi) never emits garbled glyphs. */
export function pdfSafeText(text: string | number | null | undefined): string {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/×/g, 'x')
    .replace(/÷/g, '/')
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...')
    .replace(/•/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\u00a0/g, ' ')
    .replace(/[^\x20-\x7E\n\u00C0-\u00FF]/g, '');
}

function fmtPdfPct(val: number | null | undefined, maxDecimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  const rounded = Number(val.toFixed(maxDecimals));
  const formatted = rounded.toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
  return `${formatted}%`;
}

function fmtPdfPts(val: number | null | undefined, fixedDecimals?: number): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  if (fixedDecimals !== undefined) {
    return val.toLocaleString('id-ID', {
      minimumFractionDigits: fixedDecimals,
      maximumFractionDigits: fixedDecimals,
    });
  }
  const rounded = Math.round(val * 10) / 10;
  return rounded.toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

function setStroke(doc: jsPDF, rgb: Rgb = COLOR_BORDER, width = 0.2): void {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(width);
}

function setFill(doc: jsPDF, rgb: Rgb): void {
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
}

function setTextCol(doc: jsPDF, rgb: Rgb = COLOR_BLACK): void {
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
}

function drawCellRect(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: { fill?: Rgb | null; border?: boolean; borderWidth?: number }
): void {
  const border = options?.border !== false;
  if (options?.fill) {
    setFill(doc, options.fill);
    if (border) {
      setStroke(doc, COLOR_BORDER, options.borderWidth ?? 0.2);
      doc.rect(x, y, w, h, 'FD');
    } else {
      doc.rect(x, y, w, h, 'F');
    }
  } else if (border) {
    setStroke(doc, COLOR_BORDER, options?.borderWidth ?? 0.2);
    doc.rect(x, y, w, h, 'S');
  }
}

/** Shrinks font size cleanly until a single-line string fits inside `maxW`. */
function fitSingleLineText(
  doc: jsPDF,
  rawText: string,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: {
    fontSize?: number;
    minFontSize?: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    padX?: number;
    color?: Rgb;
  }
): void {
  const safe = pdfSafeText(rawText).replace(/\n+/g, ' ').trim();
  if (!safe) return;

  const baseSize = options?.fontSize ?? 5.5;
  const minSize = options?.minFontSize ?? 3.3;
  const padX = options?.padX ?? 0.6;
  const maxTextW = Math.max(1, w - padX * 2);

  doc.setFont('helvetica', options?.bold ? 'bold' : 'normal');
  setTextCol(doc, options?.color ?? COLOR_BLACK);

  let size = baseSize;
  doc.setFontSize(size);
  while (size > minSize && doc.getTextWidth(safe) > maxTextW) {
    size = Number((size - 0.25).toFixed(2));
    doc.setFontSize(size);
  }

  let displayText = safe;
  if (doc.getTextWidth(displayText) > maxTextW) {
    while (displayText.length > 1 && doc.getTextWidth(`${displayText}...`) > maxTextW) {
      displayText = displayText.slice(0, -1);
    }
    displayText = displayText.length < safe.length ? `${displayText}...` : displayText;
  }

  const align = options?.align ?? 'center';
  const textX = align === 'left' ? x + padX : align === 'right' ? x + w - padX : x + w / 2;
  const textY = y + h / 2;
  doc.text(displayText, textX, textY, { align, baseline: 'middle' });
}

function wrapTextToLines(
  doc: jsPDF,
  rawText: string,
  maxW: number,
  fontSize: number,
  bold = false
): string[] {
  const safe = pdfSafeText(rawText).trim();
  if (!safe) return [];
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(fontSize);

  const paragraphs = safe.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      continue;
    }
    const split = doc.splitTextToSize(trimmed, Math.max(2, maxW)) as string[];
    lines.push(...split);
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function drawWrappedTextInCell(
  doc: jsPDF,
  rawText: string,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: {
    fontSize?: number;
    minFontSize?: number;
    bold?: boolean;
    align?: 'left' | 'center';
    padX?: number;
    padY?: number;
    lineFactor?: number;
    color?: Rgb;
  }
): void {
  const padX = options?.padX ?? 1.0;
  const padY = options?.padY ?? 0.9;
  const lineFactor = options?.lineFactor ?? 1.22;
  const baseSize = options?.fontSize ?? 5.8;
  const minSize = options?.minFontSize ?? 3.8;
  const availW = Math.max(2, w - padX * 2);
  const availH = Math.max(2, h - padY * 2);

  let size = baseSize;
  let lines = wrapTextToLines(doc, rawText, availW, size, options?.bold ?? false);
  let lineH = size * 0.352778 * lineFactor;

  while (size > minSize && lines.length * lineH > availH) {
    size = Number((size - 0.25).toFixed(2));
    lines = wrapTextToLines(doc, rawText, availW, size, options?.bold ?? false);
    lineH = size * 0.352778 * lineFactor;
  }

  const maxLines = Math.max(1, Math.floor(availH / Math.max(0.8, lineH)));
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    const last = lines[maxLines - 1] ?? '';
    lines[maxLines - 1] = last.length > 3 ? `${last.slice(0, -3).trimEnd()}...` : `${last}...`;
  }

  if (lines.length === 0) return;

  doc.setFont('helvetica', options?.bold ? 'bold' : 'normal');
  doc.setFontSize(size);
  setTextCol(doc, options?.color ?? COLOR_BLACK);

  const totalTextH = lines.length * lineH;
  const startY = y + (h - totalTextH) / 2 + lineH / 2;
  const align = options?.align ?? 'left';
  const textX = align === 'left' ? x + padX : x + w / 2;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line) {
      doc.text(line, textX, startY + i * lineH, { align, baseline: 'middle' });
    }
  }
}

interface IndicatorGroup {
  groupKey: string;
  no: string;
  category: string;
  indicators: KpiIndicatorRule[];
}

function groupIndicatorsSequentially(indicators: KpiIndicatorRule[]): IndicatorGroup[] {
  const groups: IndicatorGroup[] = [];
  for (let idx = 0; idx < indicators.length; idx++) {
    const ind = indicators[idx];
    const no = (ind.no || '').trim();
    const category = (ind.category || ind.name || '').trim();
    const key = no ? `no:${no}` : `idx:${idx}`;
    const existing = no ? groups.find((g) => g.groupKey === key) : undefined;
    if (existing) {
      existing.indicators.push(ind);
    } else {
      groups.push({ groupKey: key, no, category, indicators: [ind] });
    }
  }
  return groups;
}

function drawTopHeaderAndIdentity(
  doc: jsPDF,
  assessment: KpiPdfAssessmentInput,
  logoDataUrl?: string | null
): { bannerBottomY: number; tableStartY: number } {
  const topY = MARGIN_TOP;
  const topBandH = 8.6;
  const subBannerH = 4.5;
  const logoBoxW = 14.5;
  const rightMetaW = 34.0;
  const rightMetaX = X_TABLE_END - rightMetaW;

  // Top header box (Logo + Company Name + Form Metadata)
  drawCellRect(doc, MARGIN_X, topY, USABLE_W, topBandH, { borderWidth: 0.25 });
  drawCellRect(doc, MARGIN_X, topY, logoBoxW, topBandH, { borderWidth: 0.2 });
  drawCellRect(doc, rightMetaX, topY, rightMetaW, topBandH, { borderWidth: 0.25 });

  if (logoDataUrl) {
    try {
      const props = doc.getImageProperties(logoDataUrl);
      const maxW = logoBoxW - 2.2;
      const maxH = topBandH - 1.6;
      const ratio = props.width > 0 && props.height > 0 ? props.width / props.height : 1.5;
      let drawW = maxW;
      let drawH = drawW / ratio;
      if (drawH > maxH) {
        drawH = maxH;
        drawW = drawH * ratio;
      }
      const imgX = MARGIN_X + (logoBoxW - drawW) / 2;
      const imgY = topY + (topBandH - drawH) / 2;
      doc.addImage(logoDataUrl, 'PNG', imgX, imgY, drawW, drawH);
    } catch {
      fitSingleLineText(doc, 'SPINDO', MARGIN_X, topY, logoBoxW, topBandH, {
        fontSize: 6.5,
        bold: true,
        color: COLOR_RED,
      });
    }
  } else {
    fitSingleLineText(doc, 'SPINDO', MARGIN_X, topY, logoBoxW, topBandH, {
      fontSize: 6.5,
      bold: true,
      color: COLOR_RED,
    });
  }

  // Center company title aligned with full banner width
  fitSingleLineText(
    doc,
    'PT STEEL PIPE INDUSTRY OF INDONESIA Tbk',
    MARGIN_X,
    topY + 0.4,
    USABLE_W,
    3.9,
    { fontSize: 7.5, bold: true }
  );
  fitSingleLineText(doc, '(S P I N D O)', MARGIN_X, topY + 4.1, USABLE_W, 3.8, {
    fontSize: 7.2,
    bold: true,
  });

  // Top-right form info
  const metaRows: [string, string][] = [
    ['No Form', assessment.formNo || 'SKF/MR/WHT/X/02'],
    ['Revisi', String(assessment.revision ?? 0)],
    ['Halaman', '1/1'],
  ];
  const metaRowH = topBandH / 3;
  for (let i = 0; i < metaRows.length; i++) {
    const ry = topY + i * metaRowH;
    fitSingleLineText(doc, metaRows[i][0], rightMetaX + 0.5, ry, 10.5, metaRowH, {
      fontSize: 5.0,
      align: 'left',
      padX: 0.4,
    });
    fitSingleLineText(doc, ':', rightMetaX + 10.5, ry, 1.5, metaRowH, {
      fontSize: 5.0,
      align: 'center',
      padX: 0,
    });
    fitSingleLineText(doc, metaRows[i][1], rightMetaX + 12.0, ry, rightMetaW - 12.2, metaRowH, {
      fontSize: 5.0,
      align: 'left',
      padX: 0.4,
    });
  }

  // Sub-banner: KPI - <DEPARTMENT> DEPT <PERIODE>
  const bannerY = topY + topBandH;
  drawCellRect(doc, MARGIN_X, bannerY, USABLE_W, subBannerH, { borderWidth: 0.25 });
  const deptUpper = pdfSafeText(assessment.department || 'WAREHOUSE').toUpperCase();
  const bannerTitle = `KPI - ${deptUpper} DEPT ${pdfSafeText(assessment.periode)}`;
  fitSingleLineText(doc, bannerTitle, MARGIN_X, bannerY, USABLE_W, subBannerH, {
    fontSize: 7.5,
    bold: true,
  });

  // Identity rows (5 rows)
  const idStartY = bannerY + subBannerH + 0.7;
  const idRowH = 3.1;
  const idRows: [string, string, boolean][] = [
    ['Nama', assessment.employeeName || '-', true],
    ['No. Absen', assessment.absentNo || '-', false],
    ['Periode', String(assessment.periode || '-'), false],
    ['Divisi', assessment.division || '-', false],
    ['Department', assessment.department || '-', false],
  ];

  for (let i = 0; i < idRows.length; i++) {
    const ry = idStartY + i * idRowH;
    fitSingleLineText(doc, idRows[i][0], MARGIN_X + 0.4, ry, 15.5, idRowH, {
      fontSize: 5.6,
      bold: true,
      align: 'left',
      padX: 0.3,
    });
    fitSingleLineText(doc, ':', MARGIN_X + 16.0, ry, 2.0, idRowH, {
      fontSize: 5.6,
      bold: true,
      align: 'center',
      padX: 0,
    });
    fitSingleLineText(doc, idRows[i][1], MARGIN_X + 18.2, ry, 75, idRowH, {
      fontSize: 5.6,
      bold: idRows[i][2],
      align: 'left',
      padX: 0.3,
    });
  }

  return {
    bannerBottomY: bannerY + subBannerH,
    tableStartY: idStartY + idRows.length * idRowH + 0.8,
  };
}

function drawTableHeader(
  doc: jsPDF,
  startY: number,
  jabatan: string,
  bannerBottomY: number
): number {
  const band0H = 3.4; // Jabatan row
  const band1H = 3.8; // Main column titles + PERFORMANCE INDICATOR + Month Names
  const band2H = 3.4; // Poor .. Excellent
  const band3H = 3.4; // 40 .. 120 (+ Ach% | Poin across Band2+Band3)
  const bands1to3H = band1H + band2H + band3H;

  // Close outer border from sub-banner bottom through identity rows down to main header top (y1)
  const y1 = startY + band0H;
  drawCellRect(doc, MARGIN_X, bannerBottomY, USABLE_W, y1 - bannerBottomY, { borderWidth: 0.25 });

  // Band 0: Jabatan banner over months + Rata2 columns
  const monthsAndAvgW = X_TABLE_END - X_MONTHS_START;
  drawCellRect(doc, X_MONTHS_START, startY, monthsAndAvgW, band0H, { borderWidth: 0.25 });
  fitSingleLineText(
    doc,
    `Jabatan : ${jabatan || 'Sub Sect. Head'}`,
    X_MONTHS_START,
    startY,
    monthsAndAvgW,
    band0H,
    { fontSize: 5.5, bold: true }
  );

  const y2 = y1 + band1H;
  const y3 = y2 + band2H;

  // Left fixed columns spanning Band 1..3
  let cx = X_LEFT_START;
  const leftHeaders: [string, number, boolean][] = [
    ['No', COL.no, false],
    ['TASK - KPI DEPARTEMEN', COL.task, false],
    ['Unit of\nMeasure\n(Satuan)', COL.unit, true],
    ['Formula', COL.formula, false],
    ['Bobot', COL.bobot, false],
    ['Target', COL.target, false],
  ];

  for (const [label, width, multiline] of leftHeaders) {
    drawCellRect(doc, cx, y1, width, bands1to3H, { borderWidth: 0.25 });
    if (multiline) {
      drawWrappedTextInCell(doc, label, cx, y1, width, bands1to3H, {
        fontSize: 5.1,
        minFontSize: 3.6,
        bold: true,
        align: 'center',
        padX: 0.4,
      });
    } else {
      fitSingleLineText(doc, label, cx, y1, width, bands1to3H, {
        fontSize: 5.5,
        bold: true,
      });
    }
    cx += width;
  }

  // PERFORMANCE INDICATOR spanning 5 tier columns in Band 1
  const tiersW = COL.tier * 5;
  drawCellRect(doc, X_TIERS_START, y1, tiersW, band1H, { borderWidth: 0.25 });
  fitSingleLineText(doc, 'PERFORMANCE INDICATOR', X_TIERS_START, y1, tiersW, band1H, {
    fontSize: 5.4,
    bold: true,
  });

  // Band 2 & Band 3: 5 tiers with color fills
  for (let i = 0; i < KPI_TIER_LIST.length; i++) {
    const tierDef = KPI_TIER_LIST[i];
    const tx = X_TIERS_START + i * COL.tier;
    const fill = TIER_HEADER_COLORS[tierDef.tier];
    drawCellRect(doc, tx, y2, COL.tier, band2H, { fill, borderWidth: 0.2 });
    fitSingleLineText(doc, tierDef.tier, tx, y2, COL.tier, band2H, {
      fontSize: 5.0,
      bold: true,
    });

    drawCellRect(doc, tx, y3, COL.tier, band3H, { fill, borderWidth: 0.2 });
    fitSingleLineText(doc, String(tierDef.score), tx, y3, COL.tier, band3H, {
      fontSize: 5.0,
      bold: true,
    });
  }

  // Months (Januari .. Desember): Month Name in Band 1, Ach% | Poin in Band 2+3
  const monthW = COL.mAch + COL.mPts;
  const achPoinH = band2H + band3H;
  for (let m = 0; m < KPI_MONTHS.length; m++) {
    const mx = X_MONTHS_START + m * monthW;
    drawCellRect(doc, mx, y1, monthW, band1H, { borderWidth: 0.25 });
    fitSingleLineText(doc, KPI_MONTHS[m], mx, y1, monthW, band1H, {
      fontSize: 5.4,
      minFontSize: 3.8,
      bold: true,
      padX: 0.35,
    });

    drawCellRect(doc, mx, y2, COL.mAch, achPoinH, { borderWidth: 0.2 });
    fitSingleLineText(doc, 'Ach%', mx, y2, COL.mAch, achPoinH, {
      fontSize: 5.0,
      minFontSize: 3.6,
      bold: true,
      padX: 0.3,
    });

    drawCellRect(doc, mx + COL.mAch, y2, COL.mPts, achPoinH, { borderWidth: 0.2 });
    fitSingleLineText(doc, 'Poin', mx + COL.mAch, y2, COL.mPts, achPoinH, {
      fontSize: 5.0,
      minFontSize: 3.6,
      bold: true,
      padX: 0.25,
    });
  }

  // Rata2 Pencapaian & Poin spanning Band 1..3
  drawCellRect(doc, X_AVG_START, y1, COL.avgAch, bands1to3H, { borderWidth: 0.25 });
  fitSingleLineText(doc, 'Rata2', X_AVG_START, y1 + bands1to3H * 0.22, COL.avgAch, bands1to3H * 0.32, {
    fontSize: 5.1,
    minFontSize: 3.4,
    bold: true,
    padX: 0.25,
  });
  fitSingleLineText(doc, 'Pencapaian', X_AVG_START, y1 + bands1to3H * 0.48, COL.avgAch, bands1to3H * 0.34, {
    fontSize: 4.8,
    minFontSize: 3.3,
    bold: true,
    padX: 0.25,
  });

  drawCellRect(doc, X_AVG_START + COL.avgAch, y1, COL.avgPts, bands1to3H, { borderWidth: 0.25 });
  fitSingleLineText(doc, 'Poin', X_AVG_START + COL.avgAch, y1, COL.avgPts, bands1to3H, {
    fontSize: 5.2,
    bold: true,
  });

  return y1 + bands1to3H;
}

interface PreparedRow {
  type: 'category' | 'indicator';
  groupIndex: number;
  indicator?: KpiIndicatorRule;
  categoryLabel?: string;
  baseHeight: number;
}

function measureIdealIndicatorHeight(doc: jsPDF, ind: KpiIndicatorRule): number {
  const formulaLines = wrapTextToLines(doc, ind.formula || '-', COL.formula - 1.8, 5.4, false);
  const nameLines = wrapTextToLines(doc, ind.name || ind.category || '-', COL.task - 1.8, 5.5, false);
  const maxLines = Math.max(formulaLines.length, nameLines.length, 1);
  const computedH = maxLines * 2.55 + 2.4;
  return Math.max(6.8, Math.min(18.5, computedH));
}

function drawFooterSection(
  doc: jsPDF,
  gradeScale: KpiGradeThreshold[],
  finalGrade: KpiGrade,
  hasActiveMonths: boolean,
  signOff: KpiSignOffConfig,
  tableBottomY: number
): void {
  const maxFooterY = PAGE_H - MARGIN_BOTTOM - FOOTER_RESERVE_H; // 179 mm
  const footerTopY = Math.min(maxFooterY - 1.5, Math.max(tableBottomY + 5.0, maxFooterY - 22.0));

  // Left: Point / Grade scale table (7 rows + 1 header)
  const scaleX = MARGIN_X + 3.0;
  const colCondW = 9.5;
  const colGradeW = 19.5;
  const rowH = 3.0;

  drawCellRect(doc, scaleX, footerTopY, colCondW + colGradeW, rowH, { borderWidth: 0.2 });
  fitSingleLineText(doc, 'Point', scaleX, footerTopY, colCondW + colGradeW, rowH, {
    fontSize: 5.0,
    bold: true,
  });

  const scaleRows = getOrderedGradeScaleRows(gradeScale);

  for (let i = 0; i < scaleRows.length; i++) {
    const ry = footerTopY + rowH * (i + 1);
    const { conditionLabel, grade } = scaleRows[i];
    const isActive = hasActiveMonths && grade === finalGrade;
    const gradeFill = KPI_GRADE_RGB[grade] ?? null;

    drawCellRect(doc, scaleX, ry, colCondW, rowH, { borderWidth: isActive ? 0.35 : 0.2 });
    fitSingleLineText(doc, conditionLabel, scaleX, ry, colCondW, rowH, {
      fontSize: 4.8,
      bold: isActive,
    });

    drawCellRect(doc, scaleX + colCondW, ry, colGradeW, rowH, {
      fill: gradeFill,
      borderWidth: isActive ? 0.35 : 0.2,
    });
    fitSingleLineText(doc, grade, scaleX + colCondW, ry, colGradeW, rowH, {
      fontSize: 4.8,
      bold: true,
    });
  }

  // Center-right: 6-slot SPINDO Sign-Off block (Dibuat 1 | Diperiksa 2 | Disetujui 1 | Diketahui 1 | Diterima 1)
  const normalized = normalizeKpiSignOff(signOff);
  const signStartX = 54;
  const signColW = 29.0;
  const signTotalW = signColW * 6; // 174.0 mm -> ends at 228.0 mm
  const labelH = 3.8;
  const sigSpaceH = 12.6;
  const nameH = 3.8;
  const titleH = 4.6;
  const totalSignH = labelH + sigSpaceH + nameH + titleH; // 24.8 mm

  const headerGroups: Array<{ label: string; colSpan: number }> = [
    { label: formatSignOffLabel(normalized.dibuat.label), colSpan: 1 },
    { label: formatSignOffLabel(normalized.diperiksa.label), colSpan: 2 },
    { label: formatSignOffLabel(normalized.disetujui.label), colSpan: 1 },
    { label: formatSignOffLabel(normalized.diketahui.label), colSpan: 1 },
    { label: formatSignOffLabel(normalized.diterima.label), colSpan: 1 },
  ];

  let hx = signStartX;
  for (const grp of headerGroups) {
    const gw = signColW * grp.colSpan;
    drawCellRect(doc, hx, footerTopY, gw, labelH, { borderWidth: 0.2 });
    fitSingleLineText(doc, grp.label, hx, footerTopY, gw, labelH, {
      fontSize: 5.0,
      bold: true,
    });
    hx += gw;
  }

  const parties = [
    normalized.dibuat,
    normalized.diperiksa,
    normalized.diperiksa2,
    normalized.disetujui,
    normalized.diketahui,
    normalized.diterima,
  ];

  const sigY = footerTopY + labelH;
  const nameY = sigY + sigSpaceH;
  const titleY = nameY + nameH;

  for (let i = 0; i < parties.length; i++) {
    const px = signStartX + i * signColW;
    const party = parties[i];

    drawCellRect(doc, px, sigY, signColW, sigSpaceH, { borderWidth: 0.2 });

    drawCellRect(doc, px, nameY, signColW, nameH, { borderWidth: 0.2 });
    fitSingleLineText(doc, party.name || '', px, nameY, signColW, nameH, {
      fontSize: 5.0,
      minFontSize: 3.4,
      bold: true,
      padX: 0.4,
    });

    drawCellRect(doc, px, titleY, signColW, titleH, { borderWidth: 0.2 });
    drawWrappedTextInCell(doc, party.title || '', px, titleY, signColW, titleH, {
      fontSize: 4.6,
      minFontSize: 3.1,
      bold: true,
      align: 'center',
      padX: 2.3,
      padY: 0.35,
      lineFactor: 1.15,
    });
  }

  drawCellRect(doc, signStartX, footerTopY, signTotalW, totalSignH, { borderWidth: 0.25 });

  // Outer perimeter closing the footer block seamlessly with the main table above
  const scaleBottomY = footerTopY + rowH * (scaleRows.length + 1);
  const signBottomY = footerTopY + totalSignH;
  const footerBoxBottomY = Math.min(
    PAGE_H - MARGIN_BOTTOM,
    Math.max(scaleBottomY, signBottomY) + 2.8
  );
  drawCellRect(doc, MARGIN_X, tableBottomY, USABLE_W, footerBoxBottomY - tableBottomY, {
    borderWidth: 0.25,
  });
  setStroke(doc, COLOR_BORDER, 0.38);
  doc.line(MARGIN_X, tableBottomY, X_TABLE_END, tableBottomY);
}

/**
 * Renders a single SPINDO KPI form (SKF/MR/WHT/X/02) onto the current page of a jsPDF doc.
 */
function renderKpiSpindoPage(
  doc: jsPDF,
  assessment: KpiPdfAssessmentInput,
  logoDataUrl?: string | null
): void {
  const gradeScale =
    assessment.gradeScale && assessment.gradeScale.length > 0
      ? assessment.gradeScale
      : DEFAULT_KPI_GRADE_SCALE;
  const indicators = assessment.indicators || [];
  const entries = assessment.entries || [];
  const summary = computeAssessmentSummary(indicators, entries, gradeScale);

  const entryMap = new Map<string, KpiComputedEntry>();
  for (const e of entries) {
    entryMap.set(`${e.indicatorCode}__${e.month}`, e);
  }

  const { bannerBottomY, tableStartY } = drawTopHeaderAndIdentity(
    doc,
    assessment,
    logoDataUrl
  );
  const tableBodyStartY = drawTableHeader(doc, tableStartY, assessment.jabatan, bannerBottomY);

  const groups = groupIndicatorsSequentially(indicators);
  const preparedRows: PreparedRow[] = [];

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    const hasCategoryHeader = group.indicators.length > 1;
    if (hasCategoryHeader) {
      preparedRows.push({
        type: 'category',
        groupIndex: gIdx,
        categoryLabel: group.category,
        baseHeight: 3.8,
      });
    }
    for (const ind of group.indicators) {
      preparedRows.push({
        type: 'indicator',
        groupIndex: gIdx,
        indicator: ind,
        baseHeight: measureIdealIndicatorHeight(doc, ind),
      });
    }
  }

  // Scale rows smoothly so matrix + total row fills A4 Landscape cleanly and stays on Page 1
  const totalRowBaseH = 4.8;
  const availableBodyH = Math.max(30, MAX_TABLE_BOTTOM_Y - tableBodyStartY - totalRowBaseH);
  const rawBodyH = preparedRows.reduce((acc, r) => acc + r.baseHeight, 0);
  const scale = rawBodyH > 0 ? Math.min(1.22, availableBodyH / rawBodyH) : 1;

  const rowHeights = preparedRows.map((r) =>
    Math.max(r.type === 'category' ? 3.1 : 4.8, Number((r.baseHeight * scale).toFixed(2)))
  );
  const fontScale = scale < 0.85 ? Math.max(0.76, scale + 0.1) : 1;

  // Precompute vertical Y positions for each group to merge the `No` column per group
  const groupSpanY: { startY: number; endY: number }[] = [];
  let cursorY = tableBodyStartY;
  for (let i = 0; i < preparedRows.length; i++) {
    const gIdx = preparedRows[i].groupIndex;
    const h = rowHeights[i];
    if (!groupSpanY[gIdx]) {
      groupSpanY[gIdx] = { startY: cursorY, endY: cursorY + h };
    } else {
      groupSpanY[gIdx].endY = cursorY + h;
    }
    cursorY += h;
  }

  // Draw `No` column merged across each group
  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const span = groupSpanY[gIdx];
    if (!span) continue;
    drawCellRect(doc, X_LEFT_START, span.startY, COL.no, span.endY - span.startY, {
      borderWidth: 0.2,
    });
    fitSingleLineText(
      doc,
      groups[gIdx].no || String(gIdx + 1),
      X_LEFT_START,
      span.startY,
      COL.no,
      span.endY - span.startY,
      { fontSize: 5.5 * fontScale, bold: true }
    );
  }

  // Draw body rows
  let ry = tableBodyStartY;
  const taskX = X_LEFT_START + COL.no;
  const unitX = taskX + COL.task;
  const formulaX = unitX + COL.unit;
  const bobotX = formulaX + COL.formula;
  const targetX = bobotX + COL.bobot;
  const monthW = COL.mAch + COL.mPts;

  for (let i = 0; i < preparedRows.length; i++) {
    const row = preparedRows[i];
    const rh = rowHeights[i];

    if (row.type === 'category') {
      drawCellRect(doc, taskX, ry, COL.task, rh, {
        fill: COLOR_CATEGORY_GREEN,
        borderWidth: 0.2,
      });
      fitSingleLineText(doc, row.categoryLabel || '', taskX, ry, COL.task, rh, {
        fontSize: 5.1 * fontScale,
        minFontSize: 3.4,
        bold: true,
        align: 'left',
        padX: 0.8,
      });

      // Keep remaining columns on the category row framed cleanly as a sub-header band
      drawCellRect(
        doc,
        unitX,
        ry,
        X_TABLE_END - unitX,
        rh,
        { borderWidth: 0.2 }
      );
      ry += rh;
      continue;
    }

    const ind = row.indicator!;
    const agg = summary.indicatorAggregates[ind.code];
    const avgAchPct = agg?.avgAchPct ?? null;
    const avgPoints = agg?.avgPoints ?? null;
    const activeTier =
      avgAchPct !== null ? evaluateTierForAchievement(avgAchPct, ind).tier : null;

    // TASK
    drawCellRect(doc, taskX, ry, COL.task, rh, { borderWidth: 0.2 });
    drawWrappedTextInCell(doc, ind.name || ind.category || '-', taskX, ry, COL.task, rh, {
      fontSize: 5.5 * fontScale,
      minFontSize: 3.8,
      align: 'left',
      padX: 0.75,
    });

    // Unit
    drawCellRect(doc, unitX, ry, COL.unit, rh, { borderWidth: 0.2 });
    fitSingleLineText(doc, ind.unit || '%', unitX, ry, COL.unit, rh, {
      fontSize: 5.4 * fontScale,
    });

    // Formula
    drawCellRect(doc, formulaX, ry, COL.formula, rh, { borderWidth: 0.2 });
    drawWrappedTextInCell(doc, ind.formula || '-', formulaX, ry, COL.formula, rh, {
      fontSize: 5.3 * fontScale,
      minFontSize: 3.7,
      align: 'left',
      padX: 0.75,
    });

    // Bobot (red bold)
    drawCellRect(doc, bobotX, ry, COL.bobot, rh, { borderWidth: 0.2 });
    fitSingleLineText(doc, `${ind.weight}%`, bobotX, ry, COL.bobot, rh, {
      fontSize: 5.5 * fontScale,
      bold: true,
      color: COLOR_RED,
    });

    // Target
    drawCellRect(doc, targetX, ry, COL.target, rh, { borderWidth: 0.2 });
    fitSingleLineText(doc, `${ind.target}%`, targetX, ry, COL.target, rh, {
      fontSize: 5.4 * fontScale,
    });

    // 5 Performance Indicator threshold cells
    for (let t = 0; t < KPI_TIER_LIST.length; t++) {
      const tierDef = KPI_TIER_LIST[t];
      const th = ind.thresholds?.find((item) => item.tier === tierDef.tier);
      const tx = X_TIERS_START + t * COL.tier;
      const isAchieved = activeTier !== null && activeTier === tierDef.tier;
      drawCellRect(doc, tx, ry, COL.tier, rh, {
        fill: isAchieved ? COLOR_HIGHLIGHT_CREAM : null,
        borderWidth: 0.2,
      });
      if (th && th.enabled && th.displayLabel) {
        fitSingleLineText(doc, th.displayLabel, tx, ry, COL.tier, rh, {
          fontSize: 5.1 * fontScale,
          minFontSize: 3.4,
          bold: isAchieved,
          padX: 0.35,
        });
      }
    }

    // 12 Monthly cells (Ach% | Poin)
    for (let m = 1; m <= 12; m++) {
      const mx = X_MONTHS_START + (m - 1) * monthW;
      const entry = entryMap.get(`${ind.code}__${m}`);
      drawCellRect(doc, mx, ry, COL.mAch, rh, { borderWidth: 0.2 });
      drawCellRect(doc, mx + COL.mAch, ry, COL.mPts, rh, { borderWidth: 0.2 });

      if (entry && entry.achievementPct !== null) {
        fitSingleLineText(doc, fmtPdfPct(entry.achievementPct), mx, ry, COL.mAch, rh, {
          fontSize: 5.3 * fontScale,
          minFontSize: 3.8,
          padX: 0.35,
        });
      }
      if (entry && entry.points !== null) {
        fitSingleLineText(doc, fmtPdfPts(entry.points), mx + COL.mAch, ry, COL.mPts, rh, {
          fontSize: 5.3 * fontScale,
          minFontSize: 3.8,
          padX: 0.25,
        });
      }
    }

    // Rata2 Pencapaian & Poin (#FFF2CC fill)
    drawCellRect(doc, X_AVG_START, ry, COL.avgAch, rh, {
      fill: COLOR_HIGHLIGHT_CREAM,
      borderWidth: 0.2,
    });
    if (avgAchPct !== null) {
      fitSingleLineText(doc, fmtPdfPct(avgAchPct, 1), X_AVG_START, ry, COL.avgAch, rh, {
        fontSize: 5.3 * fontScale,
        minFontSize: 3.6,
        bold: false,
        padX: 0.3,
      });
    }

    drawCellRect(doc, X_AVG_START + COL.avgAch, ry, COL.avgPts, rh, {
      fill: COLOR_HIGHLIGHT_CREAM,
      borderWidth: 0.2,
    });
    if (avgPoints !== null) {
      fitSingleLineText(
        doc,
        fmtPdfPts(avgPoints, 1),
        X_AVG_START + COL.avgAch,
        ry,
        COL.avgPts,
        rh,
        {
          fontSize: 5.3 * fontScale,
          minFontSize: 3.6,
          bold: false,
          padX: 0.3,
        }
      );
    }

    ry += rh;
  }

  // Bottom Total Row (100% + monthly Grade/Score + Rata2 Grade/Score)
  const totalH = Math.max(4.4, Number((totalRowBaseH * Math.min(1, scale + 0.05)).toFixed(2)));
  const totalWeight = indicators.reduce((acc, item) => acc + (Number(item.weight) || 0), 0);

  drawCellRect(doc, bobotX, ry, COL.bobot, totalH, {
    fill: COLOR_CATEGORY_GREEN,
    borderWidth: 0.2,
  });
  fitSingleLineText(doc, `${totalWeight}%`, bobotX, ry, COL.bobot, totalH, {
    fontSize: 5.4,
    bold: true,
    color: COLOR_RED,
  });

  for (let m = 1; m <= 12; m++) {
    const mx = X_MONTHS_START + (m - 1) * monthW;
    const ms = summary.monthlySummary[m - 1];
    const hasData = ms && ms.filledCount > 0 && ms.totalPoints !== null && ms.grade !== null;
    const fill = hasData && ms.grade ? KPI_GRADE_RGB[ms.grade] : null;

    drawCellRect(doc, mx, ry, COL.mAch, totalH, { fill, borderWidth: 0.2 });
    drawCellRect(doc, mx + COL.mAch, ry, COL.mPts, totalH, { fill, borderWidth: 0.2 });

    if (hasData && ms.grade && ms.totalPoints !== null) {
      fitSingleLineText(doc, ms.grade, mx, ry, COL.mAch, totalH, {
        fontSize: 5.4,
        bold: true,
        padX: 0.25,
      });
      fitSingleLineText(doc, fmtPdfPts(ms.totalPoints), mx + COL.mAch, ry, COL.mPts, totalH, {
        fontSize: 5.4,
        bold: true,
        padX: 0.2,
      });
    }
  }

  const hasOverall = summary.activeMonths > 0;
  const overallFill = hasOverall ? KPI_GRADE_RGB[summary.finalGrade] : COLOR_HIGHLIGHT_CREAM;

  drawCellRect(doc, X_AVG_START, ry, COL.avgAch, totalH, { fill: overallFill, borderWidth: 0.2 });
  drawCellRect(doc, X_AVG_START + COL.avgAch, ry, COL.avgPts, totalH, {
    fill: overallFill,
    borderWidth: 0.2,
  });

  if (hasOverall) {
    fitSingleLineText(doc, summary.finalGrade, X_AVG_START, ry, COL.avgAch, totalH, {
      fontSize: 5.3,
      bold: true,
    });
    fitSingleLineText(
      doc,
      fmtPdfPts(summary.avgScore),
      X_AVG_START + COL.avgAch,
      ry,
      COL.avgPts,
      totalH,
      { fontSize: 5.3, bold: true }
    );
  }

  drawCellRect(doc, MARGIN_X, ry, USABLE_W, totalH, { borderWidth: 0.25 });
  drawFooterSection(doc, gradeScale, summary.finalGrade, hasOverall, assessment.signOff, ry + totalH);
}

/**
 * Generates an A4 Landscape vector jsPDF document matching PT SPINDO Tbk form SKF/MR/WHT/X/02.
 */
export function generateKpiSpindoPdfDoc(
  assessment: KpiPdfAssessmentInput,
  options?: GenerateKpiPdfOptions
): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  renderKpiSpindoPage(doc, assessment, options?.logoDataUrl);

  if (options?.autoPrint) {
    doc.autoPrint({ variant: 'non-conform' });
  }

  return doc;
}

/**
 * Generates a combined multi-page A4 Landscape vector jsPDF document (1 page per scorecard).
 */
export function generateBulkKpiSpindoPdfDoc(
  assessments: KpiPdfAssessmentInput[],
  options?: GenerateKpiPdfOptions
): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  assessments.forEach((assessment, idx) => {
    if (idx > 0) doc.addPage();
    renderKpiSpindoPage(doc, assessment, options?.logoDataUrl);
  });

  if (options?.autoPrint) {
    doc.autoPrint({ variant: 'non-conform' });
  }

  return doc;
}

/** Fetches the official SPINDO PNG logo from `/icon.png` in the browser and caches the data URL. */
export async function fetchSpindoLogoDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (!cachedLogoPromise) {
    cachedLogoPromise = (async () => {
      try {
        const res = await fetch('/icon.png', { cache: 'force-cache' });
        if (!res.ok) return null;
        const blob = await res.blob();
        return await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
      } catch {
        return null;
      }
    })();
  }
  return cachedLogoPromise;
}

export function buildKpiPdfFileName(assessment: Pick<KpiPdfAssessmentInput, 'employeeName' | 'periode'>): string {
  const safeName = (assessment.employeeName || 'KPI').replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `KPI_${safeName}_${assessment.periode}.pdf`;
}

export interface KpiPdfPreviewResult {
  blobUrl: string;
  fileName: string;
}

/** Creates an in-memory Blob URL for live preview before downloading or printing. */
export async function createKpiSpindoPdfPreview(
  assessment: KpiPdfAssessmentInput
): Promise<KpiPdfPreviewResult> {
  const logoDataUrl = await fetchSpindoLogoDataUrl();
  const doc = generateKpiSpindoPdfDoc(assessment, { logoDataUrl });
  const blob = doc.output('blob');
  return {
    blobUrl: URL.createObjectURL(blob),
    fileName: buildKpiPdfFileName(assessment),
  };
}

/** Downloads the official SKF/MR/WHT/X/02 KPI form as a crisp A4 Landscape PDF. */
export async function downloadKpiSpindoPdf(assessment: KpiPdfAssessmentInput): Promise<void> {
  const logoDataUrl = await fetchSpindoLogoDataUrl();
  const doc = generateKpiSpindoPdfDoc(assessment, { logoDataUrl });
  doc.save(buildKpiPdfFileName(assessment));
}

export function buildBulkKpiPdfFileName(assessments: Pick<KpiPdfAssessmentInput, 'periode'>[]): string {
  const periods = Array.from(new Set(assessments.map((a) => a.periode)));
  const periodLabel = periods.length === 1 ? String(periods[0]) : 'All';
  return `KPI_Semua_Scorecard_${assessments.length}_${periodLabel}.pdf`;
}

/** Creates an in-memory Blob URL for a combined multi-page PDF of multiple scorecards. */
export async function createBulkKpiSpindoPdfPreview(
  assessments: KpiPdfAssessmentInput[]
): Promise<KpiPdfPreviewResult> {
  if (assessments.length === 0) {
    throw new Error('Tidak ada scorecard KPI untuk di-export.');
  }
  const logoDataUrl = await fetchSpindoLogoDataUrl();
  const doc = generateBulkKpiSpindoPdfDoc(assessments, { logoDataUrl });
  const blob = doc.output('blob');
  return {
    blobUrl: URL.createObjectURL(blob),
    fileName: buildBulkKpiPdfFileName(assessments),
  };
}

/** Opens the combined multi-page KPI PDF with native print dialog (falls back to download if popup is blocked). */
export async function printBulkKpiSpindoPdf(assessments: KpiPdfAssessmentInput[]): Promise<void> {
  if (assessments.length === 0) return;
  const logoDataUrl = await fetchSpindoLogoDataUrl();
  const doc = generateBulkKpiSpindoPdfDoc(assessments, { logoDataUrl, autoPrint: true });
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const win = window.open(blobUrl, '_blank');
  if (!win) {
    URL.revokeObjectURL(blobUrl);
    doc.save(buildBulkKpiPdfFileName(assessments));
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

/** Opens the A4 Landscape KPI PDF with native print dialog (falls back to download if popup is blocked). */
export async function printKpiSpindoPdf(assessment: KpiPdfAssessmentInput): Promise<void> {
  const logoDataUrl = await fetchSpindoLogoDataUrl();
  const doc = generateKpiSpindoPdfDoc(assessment, { logoDataUrl, autoPrint: true });
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const win = window.open(blobUrl, '_blank');
  if (!win) {
    URL.revokeObjectURL(blobUrl);
    doc.save(buildKpiPdfFileName(assessment));
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}
