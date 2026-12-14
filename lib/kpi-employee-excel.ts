import * as XLSX from 'xlsx';
import { ACTUAL_WAREHOUSE_AREAS, parseWarehouseArea } from './warehouse-areas';

export interface ParsedKpiEmployeeRow {
  rowNumber: number;
  name: string;
  absentNo: string;
  jabatan: string;
  department: string;
  division: string;
  areaRaw: string;
  area: string;
  gudangId: number | null;
  gudangIds: number[];
  areaSpecified: boolean;
  areaError: string | null;
  templateRaw: string;
  isActive: boolean;
  isActiveSpecified: boolean;
  statusError: string | null;
}

export interface ParseKpiEmployeeWorkbookResult {
  sheetName: string;
  rows: ParsedKpiEmployeeRow[];
  warnings: string[];
  hasColumns: {
    absentNo: boolean;
    jabatan: boolean;
    department: boolean;
    division: boolean;
    area: boolean;
    template: boolean;
    status: boolean;
  };
}

function cleanText(val: unknown): string {
  return String(val ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normHeader(val: unknown): string {
  return cleanText(val)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function readWorkbookFlexible(buffer: Buffer): XLSX.WorkBook {
  const view = new Uint8Array(buffer);
  const isZip = view.length >= 2 && view[0] === 0x50 && view[1] === 0x4b;
  const isOle = view.length >= 4 && view[0] === 0xd0 && view[1] === 0xcf && view[2] === 0x11 && view[3] === 0xe0;

  if (isZip || isOle) {
    return XLSX.read(view, { type: 'array', cellDates: false });
  }

  let decoded = '';
  if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    decoded = new TextDecoder('utf-16le').decode(buffer);
  } else if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    decoded = new TextDecoder('utf-16be').decode(buffer);
  } else {
    decoded = new TextDecoder('utf-8').decode(buffer);
    if (decoded.includes('\u0000') && decoded.length > 2) {
      decoded = new TextDecoder('utf-16le').decode(buffer);
    }
  }

  const firstLine = decoded.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const fsOpt = !firstLine.includes('\t') && firstLine.includes(';') && !firstLine.includes(',')
    ? ';'
    : undefined;

  return XLSX.read(decoded, { type: 'string', cellDates: false, ...(fsOpt ? { FS: fsOpt } : {}) });
}

function findColumnIndex(
  normHeaders: string[],
  exactAliases: string[],
  partialAliases: string[],
  excludeSubstrings: string[] = []
): number {
  const isExcluded = (h: string) => excludeSubstrings.some((ex) => h.includes(ex));

  for (const alias of exactAliases) {
    const idx = normHeaders.findIndex((h) => h === alias);
    if (idx !== -1) return idx;
  }

  for (const alias of partialAliases) {
    const idx = normHeaders.findIndex((h) => h.includes(alias) && !isExcluded(h));
    if (idx !== -1) return idx;
  }

  return -1;
}

export function parseActiveCell(raw: string): {
  isActive: boolean;
  specified: boolean;
  error: string | null;
} {
  const trimmed = cleanText(raw);
  if (!trimmed) {
    return { isActive: true, specified: false, error: null };
  }

  const compact = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  if (['aktif', 'active', 'ya', 'yes', 'y', '1', 'true', 'on'].includes(compact)) {
    return { isActive: true, specified: true, error: null };
  }
  if (['nonaktif', 'tidakaktif', 'inactive', 'non', 'tidak', 'no', 'n', '0', 'false', 'off', 'resign', 'keluar'].includes(compact)) {
    return { isActive: false, specified: true, error: null };
  }

  return {
    isActive: true,
    specified: true,
    error: `Status "${trimmed}" tidak valid (gunakan Aktif / Nonaktif)`,
  };
}

const NAME_EXACT = ['namakaryawan', 'namapegawai', 'namalengkap', 'employeename', 'fullname', 'nama', 'karyawan', 'name'];
const NAME_PARTIAL = ['namakaryawan', 'employeename', 'nama'];
const NAME_EXCLUDE = ['template', 'gudang', 'area', 'divisi', 'depart', 'dept'];

export function parseKpiEmployeeWorkbook(buffer: Buffer): ParseKpiEmployeeWorkbookResult {
  const wb = readWorkbookFlexible(buffer);
  const warnings: string[] = [];

  if (!wb.SheetNames.length) {
    return {
      sheetName: '',
      rows: [],
      warnings: ['File Excel/CSV kosong atau tidak dapat dibaca.'],
      hasColumns: {
        absentNo: false,
        jabatan: false,
        department: false,
        division: false,
        area: false,
        template: false,
        status: false,
      },
    };
  }

  const sheetName =
    wb.SheetNames.find((s) => {
      const n = normHeader(s);
      return n.includes('karyawan') || n.includes('employee') || n.includes('pegawai') || n.includes('master');
    }) ?? wb.SheetNames[0];

  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    raw: false,
  });

  // Locate header row within top 15 rows by finding a column matching employee name
  let headerRowIdx = -1;
  let nameCol = -1;

  for (let r = 0; r < Math.min(matrix.length, 15); r++) {
    const rowNorm = (matrix[r] ?? []).map((cell) => normHeader(cell));
    const idx = findColumnIndex(rowNorm, NAME_EXACT, NAME_PARTIAL, NAME_EXCLUDE);
    if (idx !== -1) {
      headerRowIdx = r;
      nameCol = idx;
      break;
    }
  }

  if (headerRowIdx === -1 || nameCol === -1) {
    return {
      sheetName,
      rows: [],
      warnings: [
        `Kolom "Nama Karyawan" tidak ditemukan pada sheet "${sheetName}". Unduh template atau pastikan baris header memuat kolom "Nama Karyawan".`,
      ],
      hasColumns: {
        absentNo: false,
        jabatan: false,
        department: false,
        division: false,
        area: false,
        template: false,
        status: false,
      },
    };
  }

  const headerNorm = (matrix[headerRowIdx] ?? []).map((cell) => normHeader(cell));
  const absentCol = findColumnIndex(
    headerNorm,
    ['noabsen', 'nomorabsen', 'absentno', 'absen', 'nik', 'nip', 'nobadge', 'badge', 'idkaryawan'],
    ['absen', 'nik', 'badge']
  );
  const jabatanCol = findColumnIndex(
    headerNorm,
    ['jabatan', 'posisi', 'position', 'role', 'title'],
    ['jabatan', 'posisi', 'position']
  );
  const deptCol = findColumnIndex(
    headerNorm,
    ['department', 'departemen', 'dept', 'bagian'],
    ['depart', 'dept']
  );
  const divCol = findColumnIndex(
    headerNorm,
    ['divisi', 'division'],
    ['divisi', 'division']
  );
  const areaCol = findColumnIndex(
    headerNorm,
    ['areagudang', 'area', 'areakerja', 'gudang', 'gudangid', 'gudangpenempatan', 'warehouse', 'wh', 'penempatan', 'lokasi'],
    ['area', 'gudang', 'warehouse', 'penempatan']
  );
  const templateCol = findColumnIndex(
    headerNorm,
    ['templatedefault', 'defaulttemplate', 'templatekpi', 'template', 'namatemplate'],
    ['template']
  );
  const statusCol = findColumnIndex(
    headerNorm,
    ['status', 'statusaktif', 'isactive', 'aktif', 'active'],
    ['status', 'aktif', 'active']
  );

  const rows: ParsedKpiEmployeeRow[] = [];

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const rawRow = matrix[r] ?? [];
    const getCell = (colIdx: number) => (colIdx >= 0 ? cleanText(rawRow[colIdx]) : '');

    // Skip completely empty rows
    const hasAnyValue = rawRow.some((cell) => cleanText(cell) !== '');
    if (!hasAnyValue) continue;

    const name = getCell(nameCol);
    const absentNo = getCell(absentCol);
    const jabatan = getCell(jabatanCol);
    const department = getCell(deptCol);
    const division = getCell(divCol);
    const areaRaw = getCell(areaCol);
    const templateRaw = getCell(templateCol);
    const statusRaw = getCell(statusCol);

    const areaParsed = parseWarehouseArea(areaRaw);
    const activeParsed = parseActiveCell(statusRaw);

    rows.push({
      rowNumber: r + 1,
      name,
      absentNo,
      jabatan,
      department,
      division,
      areaRaw,
      area: areaParsed.area,
      gudangId: areaParsed.gudangId,
      gudangIds: areaParsed.gudangIds,
      areaSpecified: areaParsed.specified,
      areaError: areaParsed.error,
      templateRaw,
      isActive: activeParsed.isActive,
      isActiveSpecified: activeParsed.specified,
      statusError: activeParsed.error,
    });
  }

  if (rows.length === 0) {
    warnings.push(`Tidak ada baris data karyawan di bawah baris header (baris ${headerRowIdx + 1}).`);
  }

  return {
    sheetName,
    rows,
    warnings,
    hasColumns: {
      absentNo: absentCol !== -1,
      jabatan: jabatanCol !== -1,
      department: deptCol !== -1,
      division: divCol !== -1,
      area: areaCol !== -1,
      template: templateCol !== -1,
      status: statusCol !== -1,
    },
  };
}

export function buildEmployeeTemplateWorkbookBuffer(
  allowedGudangs: number[] | null,
  templateNames: string[]
): Buffer {
  const sampleAreaA = allowedGudangs && allowedGudangs.length > 0
    ? (allowedGudangs.length > 1 ? `Gudang ${allowedGudangs.join(', ')}` : `Gudang ${allowedGudangs[0]}`)
    : 'Office Warehouse';
  const sampleAreaB = allowedGudangs && allowedGudangs.length > 0 ? `Gudang ${allowedGudangs[0]}` : 'Gudang 3-4';
  const sampleAreaC = allowedGudangs && allowedGudangs.length > 0 ? `Gudang ${allowedGudangs[0]}` : 'Gudang 10-12';
  const sampleTpl = templateNames[0] || '';

  const mainAoa: (string | number)[][] = [
    ['Nama Karyawan', 'No. Absen', 'Jabatan', 'Department', 'Divisi', 'Area / Gudang', 'Template Default', 'Status'],
    ['M. Rizky Fauzi', 'BA558', 'Admin', 'Warehouse', 'SKF - Operation', sampleAreaA, sampleTpl, 'Aktif'],
    ['Ricky Satria', 'KA017', 'Foreman', 'Warehouse', 'SKF - Operation', sampleAreaB, sampleTpl, 'Aktif'],
    ['Usup Supriyatna', 'BA121', 'Operator', 'Warehouse', 'SKF - Operation', sampleAreaC, '', 'Aktif'],
  ];

  const mainWs = XLSX.utils.aoa_to_sheet(mainAoa);
  mainWs['!cols'] = [
    { wch: 24 },
    { wch: 14 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 20 },
    { wch: 28 },
    { wch: 12 },
  ];

  const guideAoa: (string | number)[][] = [
    ['Kolom', 'Keterangan & Format'],
    ['Nama Karyawan', 'Wajib diisi. Nama lengkap karyawan.'],
    ['No. Absen', 'Opsional, unik per karyawan (misal: KA017, BA121). Dipakai untuk pencocokan update data.'],
    ['Jabatan', 'Opsional. Default: Sub Sect. Head (atau mengikuti template default).'],
    ['Department', 'Opsional. Default: Warehouse.'],
    ['Divisi', 'Opsional. Default: SKF - Operation.'],
    ['Area / Gudang', 'Bisa isi nama area (Office Warehouse, Repair & Retur, Raw Material, Forklift & S.Box), Gudang (Gudang 1..14), merger (Gudang 3-4, Gudang 10-12), atau Semua.'],
    ['Template Default', 'Opsional. Kosongkan untuk Default Template, atau isi nama/kode template KPI yang aktif.'],
    ['Status', 'Opsional. Isi "Aktif" atau "Nonaktif" (default: Aktif).'],
    ['', ''],
    ['Daftar Area Aktual', 'Cakupan Gudang'],
    ...ACTUAL_WAREHOUSE_AREAS.map((a) => [
      a.value,
      a.gudangIds.length > 0 ? a.gudangIds.map((id) => `Gudang ${id}`).join(', ') : 'Unit / Cross-Gudang',
    ]),
  ];

  if (templateNames.length > 0) {
    guideAoa.push(['', '']);
    guideAoa.push(['Template KPI Tersedia', '']);
    for (const tName of templateNames) {
      guideAoa.push([tName, '']);
    }
  }

  const guideWs = XLSX.utils.aoa_to_sheet(guideAoa);
  guideWs['!cols'] = [{ wch: 28 }, { wch: 76 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, mainWs, 'Master_Karyawan');
  XLSX.utils.book_append_sheet(wb, guideWs, 'Panduan');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
