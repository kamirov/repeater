import { ChevronDown, Component, ExternalLink, FileText, Loader2, RotateCcw, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isValidReferenceUrl, normalizeReferenceUrl } from "@/lib/referenceUrl";
import { cn } from "@/lib/utils";
import type { Move } from "@/types/repeater";

type MoveCardProps = {
  move: Move;
  expanded: boolean;
  active?: boolean;
  dragHandle: ReactNode;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (move: Move) => void;
  onDelete: () => void;
  practiceChance: number;
  saving?: boolean;
  saveError?: string;
  onFlush?: () => void;
  onRetry?: () => void;
};

/** Shows a compact sortable move summary and an immediately persisted editor. */
export function MoveCard({
  move,
  expanded,
  active = false,
  dragHandle,
  onExpandedChange,
  onChange,
  onDelete,
  practiceChance,
  saving = false,
  saveError,
  onFlush,
  onRetry,
}: MoveCardProps) {
  const displayName = move.name.trim() || "Untitled move";
  const validReference = isValidReferenceUrl(move.referenceUrl);
  const referenceHref = normalizeReferenceUrl(move.referenceUrl);

  return (
    <article
      className={cn(
        "overflow-hidden rounded-2xl border bg-card shadow-sm transition-all",
        active ? "border-primary bg-primary/5 ring-2 ring-primary/15" : "border-border hover:border-primary/30",
      )}
    >
      <div className="flex items-stretch">
        <div className="flex shrink-0 items-center border-r border-border/70 px-1.5 text-muted-foreground">
          {dragHandle}
        </div>
        <button
          type="button"
          aria-label={`${expanded ? "Collapse" : "Edit"} ${displayName}`}
          aria-expanded={expanded}
          className="min-w-0 flex-1 px-4 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => onExpandedChange(!expanded)}
        >
          <span className="flex min-w-0 items-center gap-2">
            {move.isCombo ? <Component role="img" aria-label="Combo move" className="size-4 shrink-0 text-primary" /> : null}
            <span className={cn("min-w-0 truncate font-semibold", !move.name.trim() && "italic text-muted-foreground")}>{displayName}</span>
          </span>
          {!expanded && move.description.trim() ? (
            <span className="mt-1 block truncate text-sm text-muted-foreground">
              {move.description.trim()}
            </span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 px-2">
          {referenceHref ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild variant="ghost" size="icon-sm">
                  <a href={referenceHref} target="_blank" rel="noreferrer" aria-label={`Open reference for ${displayName}`}>
                    <ExternalLink />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open reference</TooltipContent>
            </Tooltip>
          ) : null}
          {saving ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span role="status" aria-label="Saving move" className="grid size-8 place-items-center text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                </span>
              </TooltipTrigger>
              <TooltipContent>Saving…</TooltipContent>
            </Tooltip>
          ) : null}
          <AlertDialog>
            <Tooltip>
              <TooltipTrigger asChild>
                <AlertDialogTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete ${displayName}`}>
                    <Trash2 />
                  </Button>
                </AlertDialogTrigger>
              </TooltipTrigger>
              <TooltipContent>Delete move</TooltipContent>
            </Tooltip>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {displayName}?</AlertDialogTitle>
                <AlertDialogDescription>This removes the move from this style and from future practice rounds.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={onDelete}>Delete move</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                aria-label={`${practiceChance}% chance in practice`}
                className="rounded-md border border-muted-foreground/10 bg-muted-foreground/5 px-1.5 py-0.5 text-[0.65rem] font-medium tabular-nums text-muted-foreground/55"
              >
                {practiceChance}%
              </span>
            </TooltipTrigger>
            <TooltipContent>Chance this move is picked next in practice</TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Toggle ${displayName}`}
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
          >
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", expanded && "rotate-180")} aria-hidden="true" />
          </Button>
        </div>
      </div>
      {expanded ? (
        <div className="grid gap-5 border-t border-border/70 bg-muted/25 px-5 py-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={`move-name-${move.id}`}>Move name</Label>
              <div className="flex items-center gap-2">
                <span id={`move-combo-label-${move.id}`} className="text-xs font-semibold text-muted-foreground">Combo</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Combo"
                  aria-labelledby={`move-combo-label-${move.id}`}
                  aria-checked={move.isCombo}
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-input bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    move.isCombo && "border-primary bg-primary",
                  )}
                  onClick={() => onChange({ ...move, isCombo: !move.isCombo })}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none size-3.5 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform",
                      move.isCombo && "translate-x-[17px]",
                    )}
                  />
                </button>
              </div>
            </div>
            <Input
              id={`move-name-${move.id}`}
              autoFocus={!move.name}
              autoComplete="off"
              placeholder="e.g. Cross-body lead"
              value={move.name}
              onChange={(event) => onChange({ ...move, name: event.target.value })}
              onBlur={onFlush}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`move-url-${move.id}`}>Reference URL</Label>
            <Input
              id={`move-url-${move.id}`}
              type="url"
              inputMode="url"
              placeholder="youtube.com/..."
              value={move.referenceUrl}
              aria-invalid={!validReference}
              aria-describedby={!validReference ? `move-url-error-${move.id}` : undefined}
              onChange={(event) => onChange({ ...move, referenceUrl: event.target.value })}
              onBlur={onFlush}
            />
            {!validReference ? (
              <p id={`move-url-error-${move.id}`} className="text-xs font-medium text-destructive">
                Enter a URL like youtube.com/... or include http:// or https://.
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor={`move-description-${move.id}`} className="flex items-center gap-2">
              <FileText className="size-4 text-muted-foreground" /> Description
            </Label>
            <Textarea
              id={`move-description-${move.id}`}
              placeholder="Add a cue, technique note, or reminder…"
              value={move.description}
              onChange={(event) => onChange({ ...move, description: event.target.value })}
              onBlur={onFlush}
            />
          </div>
          {saveError ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/8 px-3 py-2 text-xs text-destructive">
              <span>{saveError}</span>
              <Button type="button" variant="ghost" size="sm" onClick={onRetry}><RotateCcw /> Retry</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
