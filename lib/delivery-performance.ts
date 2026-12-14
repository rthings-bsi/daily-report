import * as XLSX from 'xlsx';
import { GUDANG_LIST, GUDANG_PREFIX } from './gudang';

export type DeliveryStatus = 'Fulfillment' | 'Shortage' | 'Over';

export interface DeliveryRow {
  id: string;
  date: string; // YYYY-MM-DD
  bulan: string;
  tahun: number;
  week: string; // W1..W5
  nomerDo: string;
  customer: string;
  gudangId: number;
  gudang: string; // e.g. "Gudang 13"
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  status: DeliveryStatus;
  createdBy?: string | null;
  createdAt?: string;
}

export interface DeliveryFilters {
  gudang: string[];
  tahun: string[];
  bulan: string[];
  week: string[];
  customer: string[];
  nomerDo: string[];
  from: string;
  to: string;
}

export interface DeliveryFilterOptionItem {
  value: string;
  count: number;
}

export interface DeliveryFilterOptions {
  gudang: DeliveryFilterOptionItem[];
  tahun: DeliveryFilterOptionItem[];
  bulan: DeliveryFilterOptionItem[];
  week: DeliveryFilterOptionItem[];
  customer: DeliveryFilterOptionItem[];
  nomerDo: DeliveryFilterOptionItem[];
  dateMin: string;
  dateMax: string;
}

export interface DeliverySummary {
  doCount: number;
  customerCount: number;
  gudangCount: number;
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  shortageCount: number;
  overCount: number;
  fulfillmentCount: number;
  shortagePcs: number;
  overPcs: number;
  fulfillmentPcs: number;
}

export interface DeliveryDateGroup {
  date: string;
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  count: number;
}

export interface DeliveryCustomerGroup {
  customer: string;
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  count: number;
}

export interface ValidatedDeliveryInput {
  date: string;
  bulan: string;
  tahun: number;
  week: string;
  nomerDo: string;
  customer: string;
  gudangId: number;
  gudang: string;
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  status: DeliveryStatus;
}

export interface DeliveryValidationResult {
  ok: boolean;
  errors: Record<string, string>;
  value: ValidatedDeliveryInput | null;
}

export const DP_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const DP_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export const DP_STATUS: DeliveryStatus[] = ['Fulfillment', 'Shortage', 'Over'];

export const DP_MAX_PCS = 10_000_000;

export const DP_CUSTOMER_OPTIONS = [
  'PT. BERDIKARI METAL ENGINEERING',
  'PT. RODA PRIMA LANCAR',
  'PT. DHARMA POLIMETAL TBK.',
  'PT. CHANDRA NUGERAHCIPTA',
  'PT. YAMAHA INDONESIA MOTOR MFG',
  'PT. MENARA TERUS MAKMUR',
  'PT. ASTEMO BEKASI MANUFACTURING',
  'PT. SETIA GUNA SEJATI',
  'PT. SMAP INDONESIA',
  'PT. SEOUL PRESS INDONESIA',
  'PT. SETIA GUNA SELARAS',
  'PT. TRIX INDONESIA',
  'PT. YUTAKA MANUFACTURING INDONESIA',
  'PT. CHANDRA NUGERAH CEMERLANG',
  'PT. SANOH INDONESIA',
  'PT. GERITJI METAL JAYA',
  'PT. SARANA INTI PRESISI',
  'PT. MOREEN INDONESIA',
  'PT. INTI GANDA PERDANA',
  'PT. DHARMA PRECISION PARTS',
  'PT. GUNA SENAPUTRA SEJAHTERA',
  'PT. INTI POLYMETAL',
  'PT. MADA WIKRI TUNGGAL',
  'PT. TRI CENTRUM FORTUNA',
  'PT. METALINDO MULTIDINAMIKA MANDIRI',
  'PT. TRIMITRA CHITRAHASTA',
  'PT. KARYA BAHANA UNIGAM',
  'PT. DAYA PRESINDO UTAMA',
  'PT. MITSUBA INDONESIA PIPE PARTS',
  'PT. GLOBAL DIMENSI METALINDO',
  'PT. SURYA ABADI ISOLASI',
  'PT. CIPTA NISSIN INDUSTRIES',
  'PT. NUSA TOYOTETSU',
  'PT. DAECHANG AUTOMOTIVE INDONESIA',
  'PT. CIPTA PERDANA LANCAR',
  'CV. KARYA HIDUP SENTOSA',
  'PT. KAWASAKI MOTOR INDONESIA',
];

export const DP_GUDANG_OPTIONS = GUDANG_LIST.map((g) => g.name);

export function dpDefaultGudangId(): number {
  return 13;
}

export function dpDefaultGudang(): string {
  return 'Gudang 13';
}

export function dpGudangName(gudangId: number): string {
  const found = GUDANG_LIST.find((g) => g.gudangId === gudangId);
  return found ? found.name : `Gudang ${gudangId}`;
}

export function parseGudangInput(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 14) {
    return raw;
  }
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();
  if (!s) return null;

  // Exact prefix match e.g. 5M / 5M01
  const prefix = s.slice(0, 2);
  if (GUDANG_PREFIX[prefix]) return GUDANG_PREFIX[prefix];

  // Number in "13", "G13", "GUDANG 13"
  const numMatch = s.match(/^(?:GUDANG\s*|GDG\s*|G\s*)?(\d{1,2})$/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    if (n >= 1 && n <= 14) return n;
  }
  return null;
}

export function dpOperationalDate(now: Date = new Date()): string {
  // ponytail: fixed 07:00 WIB shift cut-off via 7h offset; parameterize if gudang shifts ever differ
  return new Date(now.getTime() - 7 * 3_600_000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Jakarta',
  });
}

export function dpAddDaysIso(iso: string, deltaDays: number): string {
  const p = dpParseIsoDate(iso);
  if (!p) return iso;
  return new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays)).toISOString().slice(0, 10);
}

export function dpParseIsoDate(value: unknown): { year: number; month: number; day: number; iso: string } | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day, iso: `${match[1]}-${match[2]}-${match[3]}` };
}

/**
 * Flexible date parser for CSV/Excel imports: supports ISO YYYY-MM-DD,
 * Excel serial numbers, and DD/MM/YYYY or DD-MM-YYYY.
 */
export function normalizeFlexibleDate(raw: unknown): string {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 30000 && raw < 80000) {
    const utcDays = Math.floor(raw - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    const d = dmy[1].padStart(2, '0');
    const m = dmy[2].padStart(2, '0');
    const y = dmy[3];
    return `${y}-${m}-${d}`;
  }
  const ymdSlash = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/.exec(s);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
  }
  return s;
}

export function dpWeekOfMonth(day: number): string {
  return `W${Math.ceil(day / 7)}`;
}

export function dpRound2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function dpAchievement(plan: number, actual: number): number {
  const p = Number(plan) || 0;
  const a = Number(actual) || 0;
  return p > 0 ? dpRound2((a / p) * 100) : 0;
}

export function dpDerive(
  dateIso: string,
  plan: number | string,
  actual: number | string
): {
  date: string;
  bulan: string;
  tahun: number;
  week: string;
  plan: number;
  aktual: number;
  gap: number;
  achievement: number;
  status: DeliveryStatus;
} | null {
  const parsed = dpParseIsoDate(dateIso);
  if (!parsed) return null;
  const planNumber = Number(plan);
  const actualNumber = Number(actual);
  if (!Number.isFinite(planNumber) || !Number.isFinite(actualNumber)) return null;
  if (planNumber <= 0 || actualNumber < 0) return null;
  const gap = dpRound2(planNumber - actualNumber);
  const achievement = dpRound2((actualNumber / planNumber) * 100);
  const status: DeliveryStatus =
    actualNumber < planNumber ? 'Shortage' : actualNumber > planNumber ? 'Over' : 'Fulfillment';
  return {
    date: parsed.iso,
    bulan: DP_MONTHS[parsed.month - 1],
    tahun: parsed.year,
    week: dpWeekOfMonth(parsed.day),
    plan: planNumber,
    aktual: actualNumber,
    gap,
    achievement,
    status,
  };
}

function hasControlChars(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

export function dpValidateDelivery(input: {
  date?: unknown;
  nomerDo?: unknown;
  customer?: unknown;
  gudangId?: unknown;
  gudang?: unknown;
  plan?: unknown;
  aktual?: unknown;
}): DeliveryValidationResult {
  const errors: Record<string, string> = {};

  const dateRaw = typeof input.date === 'string' ? input.date.trim() : normalizeFlexibleDate(input.date);
  const parsedDate = dpParseIsoDate(dateRaw);
  if (!parsedDate) {
    errors.date = 'Tanggal wajib diisi dengan tanggal yang valid (YYYY-MM-DD).';
  }

  const nomerDo = typeof input.nomerDo === 'string' ? input.nomerDo.trim() : String(input.nomerDo ?? '').trim();
  if (!nomerDo) {
    errors.nomerDo = 'Nomer DO wajib diisi.';
  } else if (nomerDo.length < 3 || nomerDo.length > 30) {
    errors.nomerDo = 'Nomer DO harus 3–30 karakter.';
  } else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(nomerDo)) {
    errors.nomerDo = 'Nomer DO hanya boleh huruf, angka, titik, garis miring, dan strip.';
  }

  const customer =
    typeof input.customer === 'string' ? input.customer.trim().replace(/\s+/g, ' ') : '';
  if (!customer) {
    errors.customer = 'Customer wajib diisi.';
  } else if (customer.length < 2 || customer.length > 60) {
    errors.customer = 'Nama customer harus 2–60 karakter.';
  } else if (/^[=+\-@]/.test(customer)) {
    errors.customer = 'Nama customer tidak boleh diawali =, +, -, atau @.';
  } else if (hasControlChars(customer)) {
    errors.customer = 'Nama customer mengandung karakter yang tidak diizinkan.';
  }

  const resolvedGudangId =
    parseGudangInput(input.gudangId) ?? parseGudangInput(input.gudang);
  if (resolvedGudangId === null) {
    errors.gudang = 'Gudang wajib dipilih (Gudang 1 s/d Gudang 14).';
  }

  const planMissing = input.plan === undefined || input.plan === null || input.plan === '';
  const plan = planMissing ? NaN : Number(input.plan);
  if (planMissing) {
    errors.plan = 'Plan wajib diisi.';
  } else if (!Number.isInteger(plan) || plan <= 0) {
    errors.plan = 'Plan harus bilangan bulat lebih dari 0.';
  } else if (plan > DP_MAX_PCS) {
    errors.plan = 'Plan maksimal 10.000.000 pcs.';
  }

  const actualMissing = input.aktual === undefined || input.aktual === null || input.aktual === '';
  const actual = actualMissing ? NaN : Number(input.aktual);
  if (actualMissing) {
    errors.aktual = 'Aktual wajib diisi.';
  } else if (!Number.isInteger(actual) || actual < 0) {
    errors.aktual = 'Aktual harus bilangan bulat 0 atau lebih.';
  } else if (actual > DP_MAX_PCS) {
    errors.aktual = 'Aktual maksimal 10.000.000 pcs.';
  }

  if (Object.keys(errors).length > 0 || !parsedDate || resolvedGudangId === null) {
    return { ok: false, errors, value: null };
  }

  const derived = dpDerive(parsedDate.iso, plan, actual);
  if (!derived) {
    return { ok: false, errors: { date: 'Data tidak valid.' }, value: null };
  }

  return {
    ok: true,
    errors: {},
    value: {
      ...derived,
      nomerDo,
      customer,
      gudangId: resolvedGudangId,
      gudang: dpGudangName(resolvedGudangId),
    },
  };
}

export function dpEmptyFilters(day = ''): DeliveryFilters {
  return {
    gudang: [],
    tahun: [],
    bulan: [],
    week: [],
    customer: [],
    nomerDo: [],
    from: day,
    to: day,
  };
}

function dpSelected(list: string[] | undefined, value: unknown): boolean {
  if (!Array.isArray(list) || list.length === 0) return true;
  const target = String(value);
  return list.some((item) => String(item) === target);
}

export function dpFilterRows(rows: DeliveryRow[], filters: Partial<DeliveryFilters>): DeliveryRow[] {
  const from = typeof filters.from === 'string' ? filters.from.trim() : '';
  const to = typeof filters.to === 'string' ? filters.to.trim() : '';
  return rows.filter((row) => {
    if (!dpSelected(filters.gudang, row.gudang)) return false;
    if (!dpSelected(filters.tahun, row.tahun)) return false;
    if (!dpSelected(filters.bulan, row.bulan)) return false;
    if (!dpSelected(filters.week, row.week)) return false;
    if (!dpSelected(filters.customer, row.customer)) return false;
    if (!dpSelected(filters.nomerDo, row.nomerDo)) return false;
    if (from && row.date < from) return false;
    if (to && row.date > to) return false;
    return true;
  });
}

export function dpSummarize(rows: DeliveryRow[]): DeliverySummary {
  const summary: DeliverySummary = {
    doCount: rows.length,
    customerCount: 0,
    gudangCount: 0,
    plan: 0,
    aktual: 0,
    gap: 0,
    achievement: 0,
    shortageCount: 0,
    overCount: 0,
    fulfillmentCount: 0,
    shortagePcs: 0,
    overPcs: 0,
    fulfillmentPcs: 0,
  };
  const customers = new Set<string>();
  const gudangs = new Set<string>();

  for (const row of rows) {
    const plan = Number(row.plan) || 0;
    const actual = Number(row.aktual) || 0;
    summary.plan += plan;
    summary.aktual += actual;
    if (row.customer) customers.add(row.customer);
    if (row.gudang) gudangs.add(row.gudang);

    if (row.status === 'Shortage') {
      summary.shortageCount += 1;
      summary.shortagePcs += plan - actual;
    } else if (row.status === 'Over') {
      summary.overCount += 1;
      summary.overPcs += actual - plan;
    } else {
      summary.fulfillmentCount += 1;
      summary.fulfillmentPcs += plan;
    }
  }

  summary.customerCount = customers.size;
  summary.gudangCount = gudangs.size;
  summary.gap = dpRound2(summary.plan - summary.aktual);
  summary.achievement = summary.plan > 0 ? dpRound2((summary.aktual / summary.plan) * 100) : 0;
  summary.shortagePcs = dpRound2(summary.shortagePcs);
  summary.overPcs = dpRound2(summary.overPcs);
  return summary;
}

export function dpGroupByDate(rows: DeliveryRow[]): DeliveryDateGroup[] {
  const map = new Map<string, { date: string; plan: number; aktual: number; count: number }>();
  for (const row of rows) {
    const entry = map.get(row.date) || { date: row.date, plan: 0, aktual: 0, count: 0 };
    entry.plan += Number(row.plan) || 0;
    entry.aktual += Number(row.aktual) || 0;
    entry.count += 1;
    map.set(row.date, entry);
  }
  return Array.from(map.values())
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((item) => ({
      ...item,
      gap: dpRound2(item.plan - item.aktual),
      achievement: dpAchievement(item.plan, item.aktual),
    }));
}

export function dpGroupByCustomer(rows: DeliveryRow[]): DeliveryCustomerGroup[] {
  const map = new Map<string, { customer: string; plan: number; aktual: number; count: number }>();
  for (const row of rows) {
    const key = row.customer || '';
    const entry = map.get(key) || { customer: key, plan: 0, aktual: 0, count: 0 };
    entry.plan += Number(row.plan) || 0;
    entry.aktual += Number(row.aktual) || 0;
    entry.count += 1;
    map.set(key, entry);
  }
  return Array.from(map.values())
    .map((item) => ({
      ...item,
      achievement: dpAchievement(item.plan, item.aktual),
      gap: dpRound2(item.plan - item.aktual),
    }))
    .sort((a, b) => {
      if (b.plan !== a.plan) return b.plan - a.plan;
      return a.customer < b.customer ? -1 : a.customer > b.customer ? 1 : 0;
    });
}

function dpWeekNumber(week: string): number {
  const m = /^W(\d+)$/.exec(String(week));
  return m ? Number(m[1]) : 0;
}

export function dpBuildFilterOptions(rows: DeliveryRow[]): DeliveryFilterOptions {
  const gudangs: Record<string, number> = {};
  const years: Record<string, number> = {};
  const months: Record<string, number> = {};
  const weeks: Record<string, number> = {};
  const customers: Record<string, number> = {};
  const nomerDos: Record<string, number> = {};
  let minDate = '';
  let maxDate = '';

  for (const row of rows) {
    gudangs[row.gudang] = (gudangs[row.gudang] || 0) + 1;
    const yr = String(row.tahun);
    years[yr] = (years[yr] || 0) + 1;
    months[row.bulan] = (months[row.bulan] || 0) + 1;
    weeks[row.week] = (weeks[row.week] || 0) + 1;
    customers[row.customer] = (customers[row.customer] || 0) + 1;
    nomerDos[row.nomerDo] = (nomerDos[row.nomerDo] || 0) + 1;
    if (!minDate || row.date < minDate) minDate = row.date;
    if (!maxDate || row.date > maxDate) maxDate = row.date;
  }

  const toOptions = (
    rec: Record<string, number>,
    sorter: (a: DeliveryFilterOptionItem, b: DeliveryFilterOptionItem) => number
  ) =>
    Object.keys(rec)
      .map((value) => ({ value, count: rec[value] }))
      .sort(sorter);

  return {
    gudang: toOptions(gudangs, (a, b) => {
      const na = parseGudangInput(a.value) ?? 999;
      const nb = parseGudangInput(b.value) ?? 999;
      return na - nb;
    }),
    tahun: toOptions(years, (a, b) => Number(a.value) - Number(b.value)),
    bulan: toOptions(
      months,
      (a, b) =>
        DP_MONTHS.indexOf(a.value as (typeof DP_MONTHS)[number]) -
        DP_MONTHS.indexOf(b.value as (typeof DP_MONTHS)[number])
    ),
    week: toOptions(weeks, (a, b) => dpWeekNumber(a.value) - dpWeekNumber(b.value)),
    customer: toOptions(customers, (a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0)),
    nomerDo: toOptions(nomerDos, (a, b) =>
      a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' })
    ),
    dateMin: minDate,
    dateMax: maxDate,
  };
}

export function dpBuildCustomerOptions(rows: DeliveryRow[]): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const add = (name: string) => {
    const text = name.trim();
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(text);
  };
  DP_CUSTOMER_OPTIONS.forEach(add);
  rows.forEach((r) => add(r.customer || ''));
  return list.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/**
 * Formula-injection safe CSV export cell encoder.
 */
function csvCellSafe(value: string | number): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildDeliveryCsv(rows: DeliveryRow[]): string {
  const headers = [
    'Tanggal',
    'Bulan',
    'Tahun',
    'Week',
    'Nomer DO',
    'Customer',
    'Gudang',
    'Plan (pcs)',
    'Aktual (pcs)',
    'GAP (pcs)',
    'Achievement (%)',
    'Status',
  ];
  const lines = [headers.map(csvCellSafe).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.date,
        r.bulan,
        r.tahun,
        r.week,
        r.nomerDo,
        r.customer,
        r.gudang,
        r.plan,
        r.aktual,
        r.gap,
        r.achievement.toFixed(2),
        r.status,
      ]
        .map(csvCellSafe)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

export interface ParsedDeliveryImport {
  validRows: ValidatedDeliveryInput[];
  errors: { rowNumber: number; message: string }[];
}

function parseIntCell(raw: unknown): number | string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const clean = raw.trim().replace(/[.\s]/g, '').replace(/,/g, '');
    if (!clean) return '';
    const num = Number(clean);
    return Number.isFinite(num) ? Math.round(num) : raw;
  }
  return '';
}

function mapSpreadsheetRows(matrix: unknown[][], fallbackGudangId: number): ParsedDeliveryImport {
  const validRows: ValidatedDeliveryInput[] = [];
  const errors: { rowNumber: number; message: string }[] = [];
  if (!matrix.length) return { validRows, errors };

  let headerIdx = -1;
  let colMap = { date: -1, nomerDo: -1, customer: -1, gudang: -1, plan: -1, aktual: -1 };

  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const row = (matrix[i] || []).map((c) => String(c ?? '').trim().toLowerCase());
    const dIdx = row.findIndex((c) => c === 'tanggal' || c === 'date' || c === 'tgl');
    const doIdx = row.findIndex((c) => c.includes('nomer do') || c === 'no do' || c === 'do' || c === 'nomer_do');
    const cIdx = row.findIndex((c) => c.includes('customer') || c.includes('pelanggan'));
    const pIdx = row.findIndex((c) => c === 'plan' || c.includes('plan ('));
    const aIdx = row.findIndex((c) => c === 'aktual' || c === 'actual' || c.includes('aktual ('));
    if (dIdx >= 0 && doIdx >= 0 && cIdx >= 0 && pIdx >= 0 && aIdx >= 0) {
      headerIdx = i;
      const gIdx = row.findIndex((c) => c.includes('gudang') || c === 'sloc');
      colMap = { date: dIdx, nomerDo: doIdx, customer: cIdx, gudang: gIdx, plan: pIdx, aktual: aIdx };
      break;
    }
  }

  // Fallback fixed positional columns if pasted without header: Tanggal, Nomer DO, Customer, [Gudang], Plan, Aktual
  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  if (headerIdx < 0) {
    const sampleLen = (matrix[0] || []).length;
    colMap =
      sampleLen >= 6
        ? { date: 0, nomerDo: 1, customer: 2, gudang: 3, plan: 4, aktual: 5 }
        : { date: 0, nomerDo: 1, customer: 2, gudang: -1, plan: 3, aktual: 4 };
  }

  for (let r = startRow; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((cell) => String(cell ?? '').trim() === '')) continue;

    const rawDate = normalizeFlexibleDate(row[colMap.date]);
    const rawDo = String(row[colMap.nomerDo] ?? '').trim();
    const rawCustomer = String(row[colMap.customer] ?? '').trim();
    const rawGudang = colMap.gudang >= 0 ? row[colMap.gudang] : fallbackGudangId;
    const rawPlan = parseIntCell(row[colMap.plan]);
    const rawActual = parseIntCell(row[colMap.aktual]);

    const res = dpValidateDelivery({
      date: rawDate,
      nomerDo: rawDo,
      customer: rawCustomer,
      gudang: rawGudang,
      gudangId: parseGudangInput(rawGudang) ?? fallbackGudangId,
      plan: rawPlan,
      aktual: rawActual,
    });

    if (res.ok && res.value) {
      validRows.push(res.value);
    } else {
      const firstErr = Object.values(res.errors)[0] || 'Data baris tidak valid.';
      errors.push({ rowNumber: r + 1, message: firstErr });
    }
  }

  return { validRows, errors };
}

export function parseDeliveryExcelBuffer(
  buffer: ArrayBuffer | Buffer,
  fallbackGudangId: number
): ParsedDeliveryImport {
  const wb =
    buffer instanceof ArrayBuffer
      ? XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: true })
      : XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const targetSheet =
    wb.SheetNames.find((n) => n.toLowerCase() === 'delivery') || wb.SheetNames[0];
  if (!targetSheet) return { validRows: [], errors: [] };
  const sheet = wb.Sheets[targetSheet];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  return mapSpreadsheetRows(matrix, fallbackGudangId);
}

export function parseDeliveryRawText(
  rawText: string,
  fallbackGudangId: number
): ParsedDeliveryImport {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const matrix = lines.map((line) => {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    return line.split(delimiter).map((cell) => cell.trim().replace(/^"(.*)"$/, '$1'));
  });
  return mapSpreadsheetRows(matrix, fallbackGudangId);
}

export function generateDemoDeliveries(gudangIds: number[]): ValidatedDeliveryInput[] {
  const targetGudangs = gudangIds.length > 0 ? gudangIds : [13, 14];
  const customers = DP_CUSTOMER_OPTIONS.slice(0, 8);
  const baseDay = dpOperationalDate();
  const rows: ValidatedDeliveryInput[] = [];

  for (let d = 13; d >= 0; d--) {
    const iso = dpAddDaysIso(baseDay, -d);
    const countPerDay = d === 0 ? 4 : 3;

    for (let j = 0; j < countPerDay; j++) {
      const gId = targetGudangs[(d + j) % targetGudangs.length];
      const cust = customers[(d * 3 + j) % customers.length];
      const plan = [2000, 3500, 4800, 1500, 6200, 2800][(d + j) % 6];
      const variant = (d + j) % 7;
      const aktual =
        variant === 2
          ? Math.round(plan * 0.92) // Shortage
          : variant === 5
            ? Math.round(plan * 1.04) // Over
            : plan; // Fulfillment
      const nomerDo = `8010${String(71000 + d * 10 + j)}`;
      const res = dpValidateDelivery({
        date: iso,
        nomerDo,
        customer: cust,
        gudangId: gId,
        plan,
        aktual,
      });
      if (res.ok && res.value) rows.push(res.value);
    }
  }
  return rows;
}
