'use client';

import React, { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Check,
  Edit3,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { KPI_TIER_LIST, type KpiIndicatorRule } from '@/lib/kpi';
import { cn } from '@/lib/utils';
import { tierCellClass } from './kpi-ui-helpers';

const COL_PREFIX = 'col:';
const CARD_PREFIX = 'card:';

interface KanbanColumnGroup {
  category: string;
  items: KpiIndicatorRule[];
}

interface KpiKanbanBoardProps {
  indicators: KpiIndicatorRule[];
  canManage: boolean;
  onChangeIndicators: (next: KpiIndicatorRule[]) => void;
  onEditIndicator: (code: string) => void;
  onAddIndicatorToCategory: (category: string, no: string) => void;
  onDeleteIndicator: (code: string) => void;
}

function toColId(category: string): string {
  return `${COL_PREFIX}${category}`;
}

function toCardId(code: string): string {
  return `${CARD_PREFIX}${code}`;
}

function isColId(id: string): boolean {
  return id.startsWith(COL_PREFIX);
}

function isCardId(id: string): boolean {
  return id.startsWith(CARD_PREFIX);
}

function stripColPrefix(id: string): string {
  return id.slice(COL_PREFIX.length);
}

function stripCardPrefix(id: string): string {
  return id.slice(CARD_PREFIX.length);
}

function groupIntoColumns(
  indicators: KpiIndicatorRule[],
  extraEmptyCategories: string[]
): KanbanColumnGroup[] {
  const map = new Map<string, KpiIndicatorRule[]>();
  for (const ind of indicators) {
    const cat = (ind.category || '').trim() || 'Umum';
    const existing = map.get(cat);
    if (existing) {
      existing.push(ind);
    } else {
      map.set(cat, [ind]);
    }
  }
  for (const extra of extraEmptyCategories) {
    const trimmed = extra.trim();
    if (trimmed && !map.has(trimmed)) {
      map.set(trimmed, []);
    }
  }
  return Array.from(map.entries()).map(([category, items]) => ({ category, items }));
}

function flattenColumnsWithSequentialNo(columns: KanbanColumnGroup[]): KpiIndicatorRule[] {
  const next: KpiIndicatorRule[] = [];
  let seqNo = 1;
  for (const col of columns) {
    if (col.items.length === 0) continue;
    const assignedNo = String(seqNo);
    for (const item of col.items) {
      next.push({
        ...item,
        category: col.category,
        no: assignedNo,
      });
    }
    seqNo += 1;
  }
  return next;
}

interface IndicatorCardContentProps {
  indicator: KpiIndicatorRule;
  canManage: boolean;
  canDelete: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  isOverlay?: boolean;
}

function IndicatorCardContent({
  indicator,
  canManage,
  canDelete,
  onEdit,
  onDelete,
  isOverlay,
}: IndicatorCardContentProps) {
  const enabledTiers = KPI_TIER_LIST.map((t) =>
    indicator.thresholds.find((r) => r.tier === t.tier)
  ).filter((r): r is NonNullable<typeof r> => Boolean(r && r.enabled));

  return (
    <div
      className={cn(
        'neu-card p-3 rounded-xl space-y-2 border transition-all select-none',
        isOverlay
          ? 'border-[var(--neu-accent)] shadow-2xl rotate-[1.5deg] scale-[1.02]'
          : 'border-[var(--neu-border-subtle)] hover:border-[var(--neu-accent)]/40',
        canManage && !isOverlay && 'cursor-grab active:cursor-grabbing'
      )}
    >
      {/* Top badges & actions */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {canManage && (
            <GripVertical
              size={13}
              className="text-[var(--neu-text-muted)] shrink-0 opacity-70"
            />
          )}
          <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 font-mono font-extrabold text-[10.5px]">
            {indicator.weight}%
          </span>
          <span className="px-1.5 py-0.5 rounded-md bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] font-mono font-bold text-[10px]">
            Target {indicator.target}%
          </span>
        </div>

        {!isOverlay && (
          <div
            className="flex items-center gap-1 shrink-0"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {onEdit && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit();
                }}
                className="p-1 rounded-lg hover:bg-[var(--neu-row-hover)] text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] cursor-pointer transition-colors"
                title={canManage ? 'Edit detail & rentang skor' : 'Lihat detail aturan'}
              >
                <Edit3 size={12.5} />
              </button>
            )}
            {canManage && canDelete && onDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
                className="p-1 rounded-lg hover:bg-rose-500/10 text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] cursor-pointer transition-colors"
                title="Hapus indikator"
              >
                <Trash2 size={12.5} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Title */}
      <div className="text-xs font-extrabold text-[var(--neu-text)] leading-snug line-clamp-2">
        {indicator.name || '(Tanpa nama)'}
      </div>

      {/* Formula preview */}
      <div className="text-[10.5px] text-[var(--neu-text-muted)] leading-snug line-clamp-2">
        {indicator.formula || '—'}
      </div>

      {/* Compact enabled tier badges */}
      {enabledTiers.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {enabledTiers.map((t) => (
            <span
              key={t.tier}
              className={cn(
                'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold',
                tierCellClass(t.tier)
              )}
              title={`${t.tier} (${t.score}): ${t.displayLabel}`}
            >
              <span>{t.tier}</span>
              {t.displayLabel && (
                <span className="font-mono opacity-85">{t.displayLabel}</span>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface SortableKanbanCardProps {
  indicator: KpiIndicatorRule;
  canManage: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

function SortableKanbanCard({
  indicator,
  canManage,
  canDelete,
  onEdit,
  onDelete,
}: SortableKanbanCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: toCardId(indicator.code),
    disabled: !canManage,
    data: { type: 'card', category: indicator.category },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.3 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(canManage ? { ...attributes, ...listeners } : {})}
      onClick={() => {
        if (!isDragging) onEdit();
      }}
    >
      <IndicatorCardContent
        indicator={indicator}
        canManage={canManage}
        canDelete={canDelete}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </div>
  );
}

interface SortableKanbanColumnProps {
  column: KanbanColumnGroup;
  colNumber: number;
  canManage: boolean;
  totalIndicatorsCount: number;
  isDropTarget: boolean;
  onRenameCategory: (oldCat: string, newCat: string) => void;
  onRemoveEmptyCategory: (cat: string) => void;
  onAddIndicator: (category: string, no: string) => void;
  onEditIndicator: (code: string) => void;
  onDeleteIndicator: (code: string) => void;
  isOverlay?: boolean;
}

function SortableKanbanColumn({
  column,
  colNumber,
  canManage,
  totalIndicatorsCount,
  isDropTarget,
  onRenameCategory,
  onRemoveEmptyCategory,
  onAddIndicator,
  onEditIndicator,
  onDeleteIndicator,
  isOverlay,
}: SortableKanbanColumnProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: toColId(column.category),
    disabled: !canManage,
    data: { type: 'column', category: column.category },
  });

  const [renaming, setRenaming] = useState(false);
  const [catDraft, setCatDraft] = useState(column.category);

  const colWeight = column.items.reduce((s, item) => s + (Number(item.weight) || 0), 0);

  const style: React.CSSProperties = isOverlay
    ? {}
    : {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.35 : 1,
      };

  const commitRename = () => {
    const trimmed = catDraft.trim();
    if (trimmed && trimmed !== column.category) {
      onRenameCategory(column.category, trimmed);
    } else {
      setCatDraft(column.category);
    }
    setRenaming(false);
  };

  return (
    <div
      ref={isOverlay ? undefined : setNodeRef}
      style={style}
      className={cn(
        'w-[290px] sm:w-[305px] shrink-0 rounded-2xl neu-inset-sm p-3 flex flex-col gap-2.5 border transition-colors',
        isDropTarget
          ? 'border-[var(--neu-accent)] bg-[var(--neu-accent-soft)]/25'
          : 'border-transparent',
        isOverlay && 'shadow-2xl border-[var(--neu-accent)]'
      )}
    >
      {/* Column Header */}
      <div className="flex items-start justify-between gap-2 px-0.5">
        <div className="flex items-start gap-1.5 min-w-0 flex-1">
          {canManage && (
            <button
              type="button"
              {...(isOverlay ? {} : { ...attributes, ...listeners })}
              className="mt-0.5 p-1 rounded-lg hover:bg-[var(--neu-surface)] text-[var(--neu-text-muted)] cursor-grab active:cursor-grabbing shrink-0"
              title="Geser posisi kolom kategori"
            >
              <GripVertical size={13} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-1.5 py-0.5 rounded-md bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] font-mono font-extrabold text-[10px]">
                No. {colNumber}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-[var(--neu-surface)] text-[var(--neu-text-secondary)] font-mono font-bold text-[10px]">
                {colWeight}% · {column.items.length} item
              </span>
            </div>

            {renaming ? (
              <div className="flex items-center gap-1 mt-1.5">
                <input
                  autoFocus
                  value={catDraft}
                  onChange={(e) => setCatDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') {
                      setCatDraft(column.category);
                      setRenaming(false);
                    }
                  }}
                  className="neu-input flex-1 h-7 px-2 rounded-lg text-xs font-extrabold min-w-0"
                />
                <button
                  type="button"
                  onClick={commitRename}
                  className="p-1 rounded-lg neu-btn text-[var(--neu-green)] cursor-pointer"
                  title="Simpan nama kategori"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatDraft(column.category);
                    setRenaming(false);
                  }}
                  className="p-1 rounded-lg neu-btn text-[var(--neu-text-muted)] cursor-pointer"
                  title="Batal"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 mt-1 group">
                <h5 className="text-xs font-extrabold text-[var(--neu-text)] leading-snug line-clamp-2">
                  {column.category}
                </h5>
                {canManage && !isOverlay && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatDraft(column.category);
                      setRenaming(true);
                    }}
                    className="p-0.5 rounded opacity-60 hover:opacity-100 text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] cursor-pointer shrink-0"
                    title="Ubah nama kategori"
                  >
                    <Pencil size={11} />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {canManage && column.items.length === 0 && !isOverlay && (
          <button
            type="button"
            onClick={() => onRemoveEmptyCategory(column.category)}
            className="p-1 rounded-lg hover:bg-rose-500/10 text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] cursor-pointer shrink-0"
            title="Hapus kolom kosong"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Cards Stack */}
      <SortableContext
        items={column.items.map((i) => toCardId(i.code))}
        strategy={verticalListSortingStrategy}
      >
        <div className="space-y-2 min-h-[76px]">
          {column.items.length === 0 ? (
            <div className="h-[76px] rounded-xl border border-dashed border-[var(--neu-divider)] flex items-center justify-center text-[10.5px] font-semibold text-[var(--neu-text-muted)] text-center px-3">
              Seret kartu indikator ke sini atau tambah baru
            </div>
          ) : (
            column.items.map((ind) => (
              <SortableKanbanCard
                key={ind.code}
                indicator={ind}
                canManage={canManage}
                canDelete={totalIndicatorsCount > 1}
                onEdit={() => onEditIndicator(ind.code)}
                onDelete={() => onDeleteIndicator(ind.code)}
              />
            ))
          )}
        </div>
      </SortableContext>

      {/* Column Footer: Add indicator inside this category */}
      {canManage && !isOverlay && (
        <button
          type="button"
          onClick={() => onAddIndicator(column.category, String(colNumber))}
          className="w-full h-8 rounded-xl border border-dashed border-[var(--neu-divider)] hover:border-[var(--neu-accent)] text-[11px] font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <Plus size={12} /> Tambah Indikator
        </button>
      )}
    </div>
  );
}

export const KpiKanbanBoard: React.FC<KpiKanbanBoardProps> = ({
  indicators,
  canManage,
  onChangeIndicators,
  onEditIndicator,
  onAddIndicatorToCategory,
  onDeleteIndicator,
}) => {
  const [extraEmptyCategories, setExtraEmptyCategories] = useState<string[]>([]);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overContainerCat, setOverContainerCat] = useState<string | null>(null);

  const columns = useMemo(
    () => groupIntoColumns(indicators, extraEmptyCategories),
    [indicators, extraEmptyCategories]
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const findCategoryByItemId = (id: string): string | null => {
    if (isColId(id)) return stripColPrefix(id);
    if (isCardId(id)) {
      const code = stripCardPrefix(id);
      const col = columns.find((c) => c.items.some((item) => item.code === code));
      return col ? col.category : null;
    }
    return null;
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) {
      setOverContainerCat(null);
      return;
    }

    const activeStr = String(active.id);
    const overStr = String(over.id);
    const overCat = findCategoryByItemId(overStr);
    setOverContainerCat(overCat);

    if (!isCardId(activeStr) || !overCat) return;
    const activeCat = findCategoryByItemId(activeStr);
    if (!activeCat || activeCat === overCat) return;

    const activeCode = stripCardPrefix(activeStr);
    const activeColIdx = columns.findIndex((c) => c.category === activeCat);
    const overColIdx = columns.findIndex((c) => c.category === overCat);
    if (activeColIdx === -1 || overColIdx === -1) return;

    const nextCols = columns.map((c) => ({ ...c, items: [...c.items] }));
    const activeItems = nextCols[activeColIdx].items;
    const overItems = nextCols[overColIdx].items;

    const activeIndex = activeItems.findIndex((i) => i.code === activeCode);
    if (activeIndex === -1) return;

    const [moved] = activeItems.splice(activeIndex, 1);

    let insertIndex = overItems.length;
    if (isCardId(overStr)) {
      const overCode = stripCardPrefix(overStr);
      const idx = overItems.findIndex((i) => i.code === overCode);
      if (idx !== -1) {
        const isBelow =
          active.rect.current.translated &&
          active.rect.current.translated.top > over.rect.top + over.rect.height / 2;
        insertIndex = isBelow ? idx + 1 : idx;
      }
    }

    overItems.splice(insertIndex, 0, { ...moved, category: overCat });

    // Preserve emptied source column temporarily so board doesn't collapse mid-drag
    if (activeItems.length === 0) {
      setExtraEmptyCategories((prev) => (prev.includes(activeCat) ? prev : [...prev, activeCat]));
    }
    setExtraEmptyCategories((prev) => prev.filter((c) => c !== overCat));

    onChangeIndicators(flattenColumnsWithSequentialNo(nextCols));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    setOverContainerCat(null);

    if (!over) return;
    const activeStr = String(active.id);
    const overStr = String(over.id);
    if (activeStr === overStr) return;

    // 1. Reorder columns left / right
    if (isColId(activeStr)) {
      const activeCat = stripColPrefix(activeStr);
      const targetCat = findCategoryByItemId(overStr);
      if (!targetCat || activeCat === targetCat) return;
      const oldIdx = columns.findIndex((c) => c.category === activeCat);
      const newIdx = columns.findIndex((c) => c.category === targetCat);
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

      const reorderedCols = arrayMove(columns, oldIdx, newIdx);
      onChangeIndicators(flattenColumnsWithSequentialNo(reorderedCols));
      return;
    }

    // 2. Reorder card within same column
    if (isCardId(activeStr)) {
      const activeCat = findCategoryByItemId(activeStr);
      const overCat = findCategoryByItemId(overStr);
      if (!activeCat || !overCat || activeCat !== overCat) return;

      const colIdx = columns.findIndex((c) => c.category === activeCat);
      if (colIdx === -1) return;

      const activeCode = stripCardPrefix(activeStr);
      const overCode = isCardId(overStr) ? stripCardPrefix(overStr) : null;
      const items = columns[colIdx].items;
      const oldIdx = items.findIndex((i) => i.code === activeCode);
      const newIdx = overCode ? items.findIndex((i) => i.code === overCode) : items.length - 1;
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

      const nextCols = columns.map((c, idx) =>
        idx === colIdx ? { ...c, items: arrayMove(c.items, oldIdx, newIdx) } : c
      );
      onChangeIndicators(flattenColumnsWithSequentialNo(nextCols));
    }
  };

  const handleRenameCategory = (oldCat: string, newCat: string) => {
    setExtraEmptyCategories((prev) => prev.map((c) => (c === oldCat ? newCat : c)));
    const nextCols = columns.map((c) =>
      c.category === oldCat ? { ...c, category: newCat } : c
    );
    // Merge columns if target name already existed
    const mergedMap = new Map<string, KpiIndicatorRule[]>();
    for (const col of nextCols) {
      const prev = mergedMap.get(col.category);
      if (prev) {
        prev.push(...col.items);
      } else {
        mergedMap.set(col.category, [...col.items]);
      }
    }
    const mergedCols: KanbanColumnGroup[] = Array.from(mergedMap.entries()).map(
      ([category, items]) => ({ category, items })
    );
    onChangeIndicators(flattenColumnsWithSequentialNo(mergedCols));
  };

  const handleAddEmptyColumn = () => {
    const trimmed = newColName.trim();
    if (!trimmed) return;
    if (!columns.some((c) => c.category.toLowerCase() === trimmed.toLowerCase())) {
      setExtraEmptyCategories((prev) => [...prev, trimmed]);
    }
    setNewColName('');
    setAddingColumn(false);
  };

  const activeCard =
    activeId && isCardId(activeId)
      ? indicators.find((i) => i.code === stripCardPrefix(activeId)) ?? null
      : null;

  const activeColumn =
    activeId && isColId(activeId)
      ? columns.find((c) => c.category === stripColPrefix(activeId)) ?? null
      : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="flex items-start gap-3.5 overflow-x-auto pb-3 pt-1">
        <SortableContext
          items={columns.map((c) => toColId(c.category))}
          strategy={horizontalListSortingStrategy}
        >
          {columns.map((col, idx) => (
            <SortableKanbanColumn
              key={col.category}
              column={col}
              colNumber={idx + 1}
              canManage={canManage}
              totalIndicatorsCount={indicators.length}
              isDropTarget={Boolean(activeCard && overContainerCat === col.category)}
              onRenameCategory={handleRenameCategory}
              onRemoveEmptyCategory={(cat) =>
                setExtraEmptyCategories((prev) => prev.filter((c) => c !== cat))
              }
              onAddIndicator={(cat, no) => {
                setExtraEmptyCategories((prev) => prev.filter((c) => c !== cat));
                onAddIndicatorToCategory(cat, no);
              }}
              onEditIndicator={onEditIndicator}
              onDeleteIndicator={onDeleteIndicator}
            />
          ))}
        </SortableContext>

        {/* Add Category Column */}
        {canManage && (
          <div className="w-[240px] shrink-0">
            {addingColumn ? (
              <div className="p-3 rounded-2xl neu-inset-sm space-y-2">
                <input
                  autoFocus
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="Nama kategori baru..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddEmptyColumn();
                    if (e.key === 'Escape') {
                      setAddingColumn(false);
                      setNewColName('');
                    }
                  }}
                  className="neu-input w-full h-8 px-2.5 rounded-xl text-xs font-bold"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingColumn(false);
                      setNewColName('');
                    }}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-bold neu-btn cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleAddEmptyColumn}
                    className="h-7 px-3 rounded-lg text-[11px] font-bold neu-btn-primary cursor-pointer"
                  >
                    Tambah
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingColumn(true)}
                className="w-full h-12 rounded-2xl border-2 border-dashed border-[var(--neu-divider)] hover:border-[var(--neu-accent)] text-xs font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus size={14} /> Kolom Kategori
              </button>
            )}
          </div>
        )}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeCard ? (
          <div className="w-[270px]">
            <IndicatorCardContent
              indicator={activeCard}
              canManage={false}
              canDelete={false}
              isOverlay
            />
          </div>
        ) : activeColumn ? (
          <SortableKanbanColumn
            column={activeColumn}
            colNumber={columns.findIndex((c) => c.category === activeColumn.category) + 1}
            canManage={false}
            totalIndicatorsCount={indicators.length}
            isDropTarget={false}
            onRenameCategory={() => {}}
            onRemoveEmptyCategory={() => {}}
            onAddIndicator={() => {}}
            onEditIndicator={() => {}}
            onDeleteIndicator={() => {}}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
