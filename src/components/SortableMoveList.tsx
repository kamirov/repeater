import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BookOpen, GraduationCap, GripVertical } from "lucide-react";
import { useState } from "react";

import { MoveCard } from "@/components/MoveCard";
import { Button } from "@/components/ui/button";
import { getMovePracticeChances } from "@/lib/randomMove";
import { cn } from "@/lib/utils";
import type { Move } from "@/types/repeater";

type SortableMoveListProps = {
  moves: Move[];
  expandedMoveId: string | null;
  activeMoveId?: string;
  onExpandedChange: (moveId: string, expanded: boolean) => void;
  onChange: (move: Move) => void;
  onDelete: (moveId: string) => void;
  /** Receives the full order (learning moves first) and which of those ids are learned. */
  onReorder: (orderedMoveIds: string[], learnedMoveIds: string[]) => void;
  pendingMoveIds?: Set<string>;
  moveSaveErrors?: Record<string, string>;
  reordering?: boolean;
  onFlush?: (moveId: string) => Promise<void>;
  onRetry?: (moveId: string) => Promise<void>;
};

export function getReorderedMoveIds(ids: string[], activeId: string, overId: string): string[] {
  const oldIndex = ids.indexOf(activeId);
  const newIndex = ids.indexOf(overId);
  if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return ids;
  return arrayMove(ids, oldIndex, newIndex);
}

type MoveSection = "learning" | "learned";

const SECTION_DROP_IDS: Record<MoveSection, string> = {
  learning: "section:learning",
  learned: "section:learned",
};

const sectionOfDropId = (id: string): MoveSection | null =>
  id === SECTION_DROP_IDS.learning ? "learning" : id === SECTION_DROP_IDS.learned ? "learned" : null;

/**
 * Applies a drop to the two lists. `overId` is either another move or a section's drop area.
 * Returns null when nothing changes. The order always lists learning moves before learned ones.
 */
export function getMoveDrop(
  moves: Pick<Move, "id" | "learned">[],
  activeId: string,
  overId: string,
): { orderedMoveIds: string[]; learnedMoveIds: string[] } | null {
  const active = moves.find((move) => move.id === activeId);
  if (!active) return null;
  const lists: Record<MoveSection, string[]> = {
    learning: moves.filter((move) => !move.learned).map((move) => move.id),
    learned: moves.filter((move) => move.learned).map((move) => move.id),
  };
  const from: MoveSection = active.learned ? "learned" : "learning";
  const overMove = moves.find((move) => move.id === overId);
  const to = sectionOfDropId(overId) ?? (overMove ? (overMove.learned ? "learned" : "learning") : null);
  if (!to) return null;

  if (from === to) {
    if (!overMove) return null;
    const next = getReorderedMoveIds(lists[to], activeId, overId);
    if (next === lists[to]) return null;
    lists[to] = next;
  } else {
    lists[from] = lists[from].filter((id) => id !== activeId);
    const insertAt = overMove ? lists[to].indexOf(overId) : lists[to].length;
    lists[to].splice(insertAt, 0, activeId);
  }
  return { orderedMoveIds: [...lists.learning, ...lists.learned], learnedMoveIds: lists.learned };
}

/** Provides pointer, touch, and keyboard sorting for the active style's moves, split into learning and learned lists. */
export function SortableMoveList({
  moves,
  expandedMoveId,
  activeMoveId,
  onExpandedChange,
  onChange,
  onDelete,
  onReorder,
  pendingMoveIds = new Set(),
  moveSaveErrors = {},
  reordering = false,
  onFlush,
  onRetry,
}: SortableMoveListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const draggingMove = moves.find((move) => move.id === draggingId) ?? null;
  const practiceChances = getMovePracticeChances(moves);
  const sections: { key: MoveSection; moves: Move[] }[] = [
    { key: "learning", moves: moves.filter((move) => !move.learned) },
    { key: "learned", moves: moves.filter((move) => move.learned) },
  ];

  // Prefer a move under the pointer over its section's drop area, so drops land between cards.
  // Only empty sections stay targetable by proximity (keyboard dragging), since their cards can't be hit.
  const emptySectionDropIds = new Set(
    sections.filter((section) => section.moves.length === 0).map((section) => SECTION_DROP_IDS[section.key]),
  );
  const collisionDetection: CollisionDetection = (args) => {
    const isSection = (id: string | number) => sectionOfDropId(String(id)) !== null;
    const hits = pointerWithin(args);
    const moveHits = hits.filter((hit) => !isSection(hit.id));
    if (moveHits.length) return moveHits;
    if (hits.length) return hits;
    return closestCenter(args).filter((hit) => !isSection(hit.id) || emptySectionDropIds.has(String(hit.id)));
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggingId(null);
    if (!over) return;
    const drop = getMoveDrop(moves, String(active.id), String(over.id));
    if (drop) onReorder(drop.orderedMoveIds, drop.learnedMoveIds);
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    setDraggingId(String(active.id));
    onExpandedChange(String(active.id), false);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDraggingId(null)}
    >
      <div className="space-y-8">
        {sections.map((section) => (
          <MoveSectionList key={section.key} section={section.key} count={section.moves.length}>
            <SortableContext items={section.moves.map((move) => move.id)} strategy={verticalListSortingStrategy}>
              {section.moves.map((move) => (
                <SortableMove
                  key={move.id}
                  move={move}
                  expanded={expandedMoveId === move.id}
                  active={move.id === activeMoveId}
                  onExpandedChange={(expanded) => onExpandedChange(move.id, expanded)}
                  onChange={onChange}
                  onDelete={() => onDelete(move.id)}
                  practiceChance={practiceChances.get(move.id) ?? 0}
                  saving={pendingMoveIds.has(move.id)}
                  saveError={moveSaveErrors[move.id]}
                  disabled={reordering}
                  onFlush={() => void onFlush?.(move.id)}
                  onRetry={() => void onRetry?.(move.id)}
                />
              ))}
            </SortableContext>
          </MoveSectionList>
        ))}
      </div>
      {/* The overlay floats above both sections so the card stays visible while crossing between them. */}
      <DragOverlay>
        {draggingMove ? (
          <div className="cursor-grabbing opacity-90 shadow-lg">
            <MoveCard
              move={draggingMove}
              expanded={false}
              onExpandedChange={() => undefined}
              onChange={() => undefined}
              onDelete={() => undefined}
              practiceChance={practiceChances.get(draggingMove.id) ?? 0}
              dragHandle={<GripVertical aria-hidden className="mx-2 size-4" />}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

const SECTION_COPY: Record<MoveSection, { title: string; hint: string; empty: string; Icon: typeof BookOpen }> = {
  learning: {
    title: "Learning",
    hint: "Practised more often",
    empty: "Drag a move here to practise it more often.",
    Icon: BookOpen,
  },
  learned: {
    title: "Learned",
    hint: "Practised less often",
    empty: "Drag a move here once you have it down.",
    Icon: GraduationCap,
  },
};

function MoveSectionList({ section, count, children }: { section: MoveSection; count: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: SECTION_DROP_IDS[section] });
  const { title, hint, empty, Icon } = SECTION_COPY[section];
  const headingId = `moves-${section}-heading`;

  return (
    <section aria-labelledby={headingId}>
      <div className="mb-4 flex items-center gap-3 border-b border-border pb-2">
        <Icon aria-hidden className="size-4 shrink-0 text-primary" />
        <h2 id={headingId} className="font-display text-xl font-medium tracking-tight">{title}</h2>
        <span className="text-xs text-muted-foreground">{count}</span>
        <span className="ml-auto text-xs text-muted-foreground">{hint}</span>
      </div>
      <div
        ref={setNodeRef}
        className={cn("space-y-3 rounded-xl", count === 0 && "min-h-16", isOver && "bg-primary/5")}
        aria-label={`${title} moves`}
      >
        {children}
        {count === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">{empty}</p>
        ) : null}
      </div>
    </section>
  );
}

function SortableMove({
  move,
  expanded,
  active,
  onExpandedChange,
  onChange,
  onDelete,
  practiceChance,
  saving,
  saveError,
  disabled,
  onFlush,
  onRetry,
}: {
  move: Move;
  expanded: boolean;
  active: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (move: Move) => void;
  onDelete: () => void;
  practiceChance: number;
  saving: boolean;
  saveError?: string;
  disabled: boolean;
  onFlush: () => void;
  onRetry: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: move.id, disabled });

  return (
    <div
      ref={setNodeRef}
      className={isDragging ? "opacity-30" : undefined}
      style={{ transform: isDragging ? undefined : CSS.Transform.toString(transform), transition }}
    >
      <MoveCard
        move={move}
        expanded={expanded}
        active={active}
        onExpandedChange={onExpandedChange}
        onChange={onChange}
        onDelete={onDelete}
        practiceChance={practiceChance}
        saving={saving}
        saveError={saveError}
        onFlush={onFlush}
        onRetry={onRetry}
        dragHandle={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
            aria-label={`Reorder ${move.name.trim() || "untitled move"}`}
            disabled={disabled}
            {...attributes}
            {...listeners}
          >
            <GripVertical />
          </Button>
        }
      />
    </div>
  );
}
