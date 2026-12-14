'use client';

import { useEffect } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';

interface KpiPdfPreviewModalProps {
  open: boolean;
  previewUrl: string | null;
  fileName: string;
  employeeName: string;
  periode: number | string;
  onClose: () => void;
  onPrint: () => void;
}

export function KpiPdfPreviewModal({
  open,
  previewUrl,
  fileName,
  employeeName,
  periode,
  onClose,
  onPrint,
}: KpiPdfPreviewModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !previewUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="neu-card w-[96vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden p-3 sm:p-4 gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--neu-border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl neu-inset-sm flex items-center justify-center shrink-0">
              <FileText size={16} className="text-[var(--neu-accent)]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[var(--neu-text)] truncate">
                Preview PDF — Form KPI SPINDO
              </h3>
              <p className="text-[11px] text-[var(--neu-text-muted)] truncate">
                {employeeName} • Periode {periode} • {fileName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPrint}
              className="h-8 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={13} />
              <span>Cetak</span>
            </button>

            <a
              href={previewUrl}
              download={fileName}
              className="h-8 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5"
            >
              <Download size={13} />
              <span>Download PDF</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
              title="Tutup preview"
              aria-label="Tutup preview"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Live PDF Preview */}
        <div className="flex-1 min-h-0 rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-900 border border-[var(--neu-border)]">
          <iframe
            src={previewUrl}
            title={`Preview ${fileName}`}
            className="w-full h-full border-0"
          />
        </div>
      </div>
    </div>
  );
}
