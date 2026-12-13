"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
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

import { MAX_NAME_LENGTH, cleanName, loadName, saveName } from "./name";

type Props = {
  /** Called with the chosen name once the prompt closes. */
  onName?: (name: string) => void;
};

/**
 * Asks for a name on every visit, filled in with the last one so returning
 * players can just confirm it. Reloading the page is how you change it.
 */
export function NamePrompt({ onName }: Props) {
  const [open, setOpen] = useState(true);
  const [value, setValue] = useState(loadName);
  const name = cleanName(value);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name) return;
    saveName(name);
    setOpen(false);
    onName?.(name);
  };

  return (
    // No `onOpenChange`: a name is required, so only submitting closes it,
    // not Escape or a click outside.
    <Dialog open={open}>
      <DialogContent showCloseButton={false}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>What should we call you?</DialogTitle>
            <DialogDescription>Everyone at the table will see this name.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={value}
              maxLength={MAX_NAME_LENGTH}
              autoComplete="nickname"
              onChange={(event) => setValue(event.target.value)}
              // Typing replaces the remembered name; Enter keeps it.
              onFocus={(event) => event.currentTarget.select()}
            />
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
