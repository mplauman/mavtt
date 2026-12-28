"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { type ReportStatus, submitBugReport } from "../debug";

type Props = {
  onCancel?: () => void;
  onSaved?: (id: string) => void;
  autoFocus?: boolean;
};

/** Compact form for attaching an optional note to a saved diagnostic report. */
export function ReportIssueForm({ onCancel, onSaved, autoFocus = false }: Props) {
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<ReportStatus>("idle");

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatus("sending");
    const res = await submitBugReport(note);
    if (res.ok) {
      setNote("");
      setStatus({ savedId: res.id });
      onSaved?.(res.id);
    } else {
      setStatus({ error: res.error });
    }
  };

  if (typeof status === "object" && "savedId" in status) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-foreground">Saved report {status.savedId}</span>
        {onCancel && (
          <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
            Done
          </Button>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-2">
      <label htmlFor="bug-report-note" className="text-xs font-medium text-muted-foreground">
        What happened? (saved with diagnostics)
      </label>
      <textarea
        id="bug-report-note"
        rows={2}
        autoFocus={autoFocus}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional note, e.g. pressed C after unhiding fog…"
        className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-destructive">
          {typeof status === "object" && "error" in status ? `Could not save (${status.error})` : ""}
        </span>
        <div className="flex items-center gap-1.5">
          {onCancel && (
            <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" size="xs" disabled={status === "sending"}>
            {status === "sending" ? "Saving…" : "Save report"}
          </Button>
        </div>
      </div>
    </form>
  );
}
