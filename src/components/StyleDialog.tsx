import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { StyleDetails } from "@/types/repeater";

type StyleDialogMode = "create" | "edit";

type StyleDialogProps = {
  mode: StyleDialogMode;
  initialName?: string;
  initialDescription?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSubmit: (details: StyleDetails) => void;
  children?: ReactNode;
};

/** Collects a dance-style name for create flows, and a name plus optional description for edits. */
export function StyleDialog({
  mode,
  initialName = "",
  initialDescription = "",
  open,
  onOpenChange,
  onSubmit,
  children,
}: StyleDialogProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const resolvedOpen = open ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  const isCreate = mode === "create";

  return (
    <Dialog open={resolvedOpen} onOpenChange={setOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isCreate ? "Add a dance style" : "Edit style"}</DialogTitle>
          <DialogDescription>
            {isCreate
              ? "Create a home for the moves you want to practice together."
              : "Rename this repertoire or add a short description."}
          </DialogDescription>
        </DialogHeader>
        {/* The content unmounts while closed, so the form's fields start fresh on every open. */}
        <StyleDialogForm
          mode={mode}
          initialName={initialName}
          initialDescription={initialDescription}
          onCancel={() => setOpen(false)}
          onSubmit={(details) => {
            onSubmit(details);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function StyleDialogForm({
  mode,
  initialName,
  initialDescription,
  onCancel,
  onSubmit,
}: {
  mode: StyleDialogMode;
  initialName: string;
  initialDescription: string;
  onCancel: () => void;
  onSubmit: (details: StyleDetails) => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const isCreate = mode === "create";

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        onSubmit({ name: name.trim(), description: description.trim() });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor={`${mode}-style-name`}>Style name</Label>
        <Input
          id={`${mode}-style-name`}
          autoFocus
          autoComplete="off"
          placeholder="e.g. Salsa on 2"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {isCreate ? null : (
        <div className="space-y-2">
          <Label htmlFor={`${mode}-style-description`}>Description (optional)</Label>
          <Textarea
            id={`${mode}-style-description`}
            placeholder="e.g. Footwork and partnerwork from Thursday class"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim()}>
          {isCreate ? "Create style" : "Save style"}
        </Button>
      </DialogFooter>
    </form>
  );
}
