import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronsLeft, ChevronsRight, Loader2, Monitor, Moon, MoreHorizontal, Pencil, Plus, Sun, Trash2 } from "lucide-react";
import { useState } from "react";

import { StyleDialog } from "@/components/StyleDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useTheme } from "@/providers/ThemeProvider";
import type { DanceStyle, StyleDetails } from "@/types/repeater";

type StyleNavigationProps = {
  styles: DanceStyle[];
  activeStyleId: string | null;
  pendingStyleIds?: Set<string>;
  onCreate: (name: string) => void;
  onEdit: (styleId: string, details: StyleDetails) => void;
  onDelete: (styleId: string) => void;
  onSelect: (styleId: string) => void;
  onReorder?: (styleIds: string[]) => void;
  onNavigate?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  className?: string;
};

/** Renders the style library, style actions, and persisted theme control. */
export function StyleNavigation({
  styles,
  activeStyleId,
  pendingStyleIds = new Set(),
  onCreate,
  onEdit,
  onDelete,
  onSelect,
  onReorder,
  onNavigate,
  collapsed = false,
  onToggleCollapse,
  className,
}: StyleNavigationProps) {
  const { theme, cycleTheme } = useTheme();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = styles.map((style) => style.id);
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder?.(arrayMove(ids, oldIndex, newIndex));
  };

  return (
    <div className={cn("flex h-full flex-col", className)}>
      <div className={cn("flex items-center border-b border-sidebar-border", collapsed ? "justify-center px-2 py-4" : "justify-between px-5 py-6")}>
        {collapsed ? null : <Brand />}
        {onToggleCollapse ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={collapsed ? "Expand style navigation" : "Collapse style navigation"}
                onClick={onToggleCollapse}
              >
                {collapsed ? <ChevronsRight /> : <ChevronsLeft />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{collapsed ? "Expand styles" : "Collapse styles"}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <div className={cn("flex-1 overflow-y-auto py-5", collapsed ? "px-2" : "px-3")}>
        <div className={cn("mb-3 flex items-center", collapsed ? "justify-center" : "justify-between px-2")}>
          <p className="text-[0.68rem] font-bold uppercase tracking-[0.2em] text-muted-foreground">
            <span className={collapsed ? "sr-only" : undefined}>Dance styles</span>
          </p>
          <StyleDialog mode="create" onSubmit={({ name }) => onCreate(name)}>
            <Button size="icon-sm" variant="ghost" aria-label="Add dance style">
              <Plus />
            </Button>
          </StyleDialog>
        </div>
        {styles.length ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={styles.map((style) => style.id)} strategy={verticalListSortingStrategy}>
          <nav aria-label="Dance styles" className="space-y-1.5">
            {styles.map((style) => (
              <StyleNavigationItem
                key={style.id}
                style={style}
                active={style.id === activeStyleId}
                pending={pendingStyleIds.has(style.id)}
                collapsed={collapsed}
                onSelect={() => {
                  onSelect(style.id);
                  onNavigate?.();
                }}
                onEdit={(details) => onEdit(style.id, details)}
                onDelete={() => onDelete(style.id)}
              />
            ))}
          </nav>
            </SortableContext>
          </DndContext>
        ) : (
          collapsed ? (
            <div className="grid place-items-center rounded-xl border border-dashed border-sidebar-border py-3 text-muted-foreground">
              <span aria-hidden="true">—</span>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-sidebar-border px-4 py-7 text-center">
              <p className="font-display text-lg">Your floor is open</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Add a style to begin your repertoire.
              </p>
            </div>
          )
        )}
      </div>
      <div className="border-t border-sidebar-border p-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" className={cn("w-full justify-start", collapsed && "justify-center px-0")} onClick={cycleTheme}>
              {theme === "light" ? <Sun /> : theme === "dark" ? <Moon /> : <Monitor />}
              <span className={collapsed ? "sr-only" : undefined}>{theme === "light" ? "Light theme" : theme === "dark" ? "Dark theme" : "System theme"}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{theme === "light" ? "Light theme" : theme === "dark" ? "Dark theme" : "System theme"}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

function StyleNavigationItem({
  style,
  active,
  pending,
  collapsed,
  onSelect,
  onEdit,
  onDelete,
}: {
  style: DanceStyle;
  active: boolean;
  pending: boolean;
  collapsed: boolean;
  onSelect: () => void;
  onEdit: (details: StyleDetails) => void;
  onDelete: () => void;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: style.id });
  // Drag is bound to the select button only (no keyboard sensor) so dialog typing never starts a drag.
  const dragProps = { ...attributes, ...listeners };
  const sortableStyle = { transform: CSS.Transform.toString(transform), transition };

  if (collapsed) {
    return (
      <div ref={setNodeRef} style={sortableStyle} className={cn(isDragging && "relative z-20 opacity-70")}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={style.name}
            aria-current={active ? "page" : undefined}
            {...dragProps}
            className={cn(
              "mx-auto grid size-10 place-items-center rounded-xl border text-sm font-bold outline-none transition focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              active
                ? "border-sidebar-border bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
                : "border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60",
            )}
            onClick={() => {
              onSelect();
            }}
          >
            {style.name.trim().slice(0, 1).toUpperCase()}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{style.name}</TooltipContent>
      </Tooltip>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={sortableStyle}
      className={cn(
        "group flex items-center rounded-xl border border-transparent transition",
        isDragging && "relative z-20 opacity-70",
        active
          ? "border-sidebar-border bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
          : "text-sidebar-foreground hover:bg-sidebar-accent/60",
      )}
    >
      <button
        type="button"
        aria-label={style.name}
        {...dragProps}
        className="min-w-0 flex-1 cursor-grab px-3 py-3 text-left outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        aria-current={active ? "page" : undefined}
        onClick={onSelect}
      >
        <span className="block truncate text-sm font-semibold">{style.name}</span>
        {pending ? (
          <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Saving…</span>
        ) : null}
      </button>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="mr-1 opacity-65 group-hover:opacity-100"
                aria-label={`Manage ${style.name}`}
                disabled={pending}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Style actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditOpen(true)}>
            <Pencil /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <StyleDialog
        mode="edit"
        initialName={style.name}
        initialDescription={style.description}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSubmit={onEdit}
      />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {style.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the style and all {style.moves.length} of its moves from the shared library.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete}>Delete style</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function Brand() {
  return (
    <div className="flex items-center gap-3">
      <img src="/icon.svg" alt="" className="size-10 rounded-2xl shadow-sm" />
      <div>
        <p className="font-display text-xl font-medium leading-none">Repeater</p>
        <p className="mt-1 text-[0.65rem] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          Dance practice
        </p>
      </div>
    </div>
  );
}
