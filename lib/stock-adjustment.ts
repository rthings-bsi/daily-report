import { StockReportSummary } from '@/components/StockReport';
import { ProcessedMovement, ProcessedStock } from '@/lib/excel-parser';
import { isPenampunganSloc } from './gudang';

export function adjustStockSummaryWithMovements(
  baseSummary: StockReportSummary | undefined,
  baseStocks: ProcessedStock[],
  movements: ProcessedMovement[]
): StockReportSummary | undefined {
  // Jika baseSummary kosong dan baseStocks juga kosong, tidak ada baseline yang bisa di-adjust.
  if (!baseSummary && baseStocks.length === 0) return undefined;

  // Build baseline dari summaryProp (kalo mode aggregate) ATAU dari raw stocks
  const result: StockReportSummary = baseSummary ? JSON.parse(JSON.stringify(baseSummary)) : {
    fast: { count: 0, totalTon: 0 },
    slow: { count: 0, totalTon: 0 },
    penampungan: { count: 0, totalTon: 0 }
  };

  // Kalo baseSummary GAK ada tapi ada raw stocks, kita build manual
  if (!baseSummary && baseStocks.length > 0) {
    for (const s of baseStocks) {
      const isPenampungan = isPenampunganSloc(s.sloc) || s.status === 'Sloc Penampungan';
      const ton = (s.tonnage || 0) / 1000;
      const itemCnt = s.itemCount ?? 1;
      if (isPenampungan) {
        result.penampungan.count += itemCnt;
        result.penampungan.totalTon += ton;
      } else if (s.status === 'Fast Moving') {
        result.fast.count += itemCnt;
        result.fast.totalTon += ton;
      } else if (s.status === 'Slow Moving') {
        result.slow.count += itemCnt;
        result.slow.totalTon += ton;
      }
    }
  }

  const applyDelta = (category: 'fast' | 'slow' | 'penampungan', group: string, count: number, ton: number) => {
    if (group === 'Masuk') {
      result[category].count += count;
      result[category].totalTon += ton;
    } else if (group === 'Keluar') {
      result[category].count -= count;
      result[category].totalTon -= ton;
      if (result[category].count < 0) result[category].count = 0;
      if (result[category].totalTon < 0) result[category].totalTon = 0;
    }
  };

  // Adjustment logic berdasar data Movement In / Out
  for (const mov of movements) {
    const isPenampungan = isPenampunganSloc(mov.storageLocation);
    const totalCountUnits = mov.unitQuantity || 0;
    const totalTon = (mov.quantity || 0) / 1000;

    if (isPenampungan) {
      applyDelta('penampungan', mov.group, totalCountUnits, totalTon);
      continue;
    }

    const hasPrecomputed = mov.fastWeight !== undefined || mov.slowWeight !== undefined || mov.fastCount !== undefined || mov.slowCount !== undefined;
    if (hasPrecomputed) {
      const sign = mov.quantity < 0 ? -1 : 1;
      const fW = Math.abs(mov.fastWeight || 0);
      const sW = Math.abs(mov.slowWeight || 0);
      const sumW = fW + sW;
      const fUnits = sumW > 0 ? Math.round(totalCountUnits * (fW / sumW)) : (mov.fastCount ? totalCountUnits : 0);
      const sUnits = totalCountUnits - fUnits;
      if (fW > 0 || (mov.fastCount || 0) > 0) {
        applyDelta('fast', mov.group, fUnits, (sign * fW) / 1000);
      }
      if (sW > 0 || (mov.slowCount || 0) > 0) {
        applyDelta('slow', mov.group, sUnits, (sign * sW) / 1000);
      }
      continue;
    }

    if (mov.movementStatus === 'Fast') {
      applyDelta('fast', mov.group, totalCountUnits, totalTon);
    } else if (mov.movementStatus === 'Slow') {
      applyDelta('slow', mov.group, totalCountUnits, totalTon);
    }
  }

  return result;
}