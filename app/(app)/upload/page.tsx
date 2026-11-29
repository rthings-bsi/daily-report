'use client';

import { useState, useEffect } from 'react';
import { UploadCard } from '@/components/UploadCard';
import { ArchiveTable } from '@/components/ArchiveTable';
import { PageHeader } from '@/components/PageHeader';
import { FileUp, Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ProcessedMovement, ProcessedStock } from '@/lib/excel-parser';
import { preparePreSummarizedUpload } from '@/lib/aggregation';
import { motion } from 'framer-motion';

export default function UploadPage() {
  const router = useRouter();
  const { data: authSession, status } = useSession();
  const isAdmin = authSession?.user?.role === 'admin';
  const userPerms = authSession?.user?.permissions ?? [];
  const hasAccess = isAdmin || userPerms.includes('upload');

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && !hasAccess) {
      router.push('/');
    }
  }, [status, hasAccess, router]);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [summaryBadge, setSummaryBadge] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  // bumps after every successful save so ArchiveTable re-fetches
  const [archiveKey, setArchiveKey] = useState(0);

  const saveToDb = async (movs: ProcessedMovement[], stks: ProcessedStock[], fileName: string, stockCards?: any[]) => {
    setSaving(true);
    try {
      // Auto-sum & deduplicate Excel rows in the browser BEFORE uploading to DB
      const pre = preparePreSummarizedUpload({
        movements: movs,
        stocks: stks,
        stockCards: stockCards || [],
      });

      const dateCounts: Record<string, number> = {};
      pre.movementSummaries.forEach(m => { dateCounts[m.dateStr] = (dateCounts[m.dateStr] || 0) + (m.totalCount || 1); });
      const sortedDates = Object.entries(dateCounts).sort((a, b) => b[1] - a[1]);

      let dateStr = '';
      if (sortedDates.length > 0) {
        dateStr = sortedDates[0][0];
      } else {
        const now = new Date();
        dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      }

      let label = dateStr;
      if (dateStr) {
        const parts = dateStr.split('-');
        if (parts.length === 3) {
          const y = parts[0];
          const m = parseInt(parts[1]);
          const d = parts[2];
          const monthsNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
          label = `${d.padStart(2, '0')} ${monthsNames[m - 1]} ${y}`;
        }
      }

      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          dateStr,
          fileName,
          ...pre,
        }),
      });

      if (res.ok) {
        const { reportSessionId } = await res.json();
        const rawCount = pre.stats.rawRowCount ?? movs.length;
        const sumCount = pre.movementSummaries.length;
        setSummaryBadge(`Autosum ${rawCount.toLocaleString('id-ID')} → ${sumCount.toLocaleString('id-ID')} ringkasan`);
        setActiveSessionId(reportSessionId);
        setSaved(true);
        setArchiveKey((k) => k + 1);
        setTimeout(() => setSaved(false), 3000);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (activeSessionId) {
      router.push(`/?reportSessionId=${activeSessionId}`);
    }
  }, [activeSessionId, router]);

  if (status === 'authenticated' && !hasAccess) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] transition-colors duration-200">
      <PageHeader icon={FileUp} title="Sinkronisasi Data" subtitle="Import file raw export dari SAP" className="print:hidden">
        {(saving || saved) && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className={`flex items-center gap-1.5 px-3 h-8 rounded-xl neu-inset-sm font-mono text-[11px] font-semibold ${
              saving ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-green)]'
            }`}
          >
            {saving ? (
              <div className="w-3 h-3 border-[2px] border-[var(--neu-divider)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
            ) : (
              <Check size={12} strokeWidth={2.5} />
            )}
            {saving ? 'Autosum & Sinkronisasi...' : (summaryBadge || 'Tersimpan')}
          </motion.div>
        )}

      </PageHeader>

      {/* Content */}
      <div className="max-w-[1400px] mx-auto px-6 py-8 space-y-8">
        <UploadCard
          onDataLoaded={async (data) => {
            await saveToDb(data.movements, data.stocks, 'uploaded-file', data.stockCards);
          }}
        />
        <ArchiveTable refreshKey={archiveKey} />
      </div>
    </div>
  );
}
