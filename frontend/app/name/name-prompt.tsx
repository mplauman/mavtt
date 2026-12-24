"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type View, loadView, saveView } from "../room/view";
import { MAX_NAME_LENGTH, cleanName, loadName, saveName } from "./name";

type Props = {
  onName?: (name: string, view: View) => void;
};

export function NamePrompt({ onName }: Props) {
  const [open, setOpen] = useState(true);
  const [value, setValue] = useState(loadName);
  const [view, setView] = useState<View>(loadView);
  const name = cleanName(value);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name) return;
    saveName(name);
    saveView(view);
    setOpen(false);
    onName?.(name, view);
  };

  return (
    <Dialog open={open} modal>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>What should we call you?</DialogTitle>
            <DialogDescription>Everyone at the table will see this name.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="name">Name</Label>
            <div className="flex items-center gap-3">
              <Input
                id="name"
                value={value}
                maxLength={MAX_NAME_LENGTH}
                autoComplete="nickname"
                onChange={(event) => setValue(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
              />
              <div className="flex shrink-0 items-center gap-2">
                <Checkbox
                  id="gm-view"
                  checked={view === "gm"}
                  onCheckedChange={(checked) => setView(checked === true ? "gm" : "player")}
                />
                <Label htmlFor="gm-view">GM</Label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name}>
              OK
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
