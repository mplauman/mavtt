"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CONTROLS_DOC, type ControlsDoc } from "@/gen/controls";
import { ReportIssueForm } from "./report-issue";

type Token = { kind: "text" | "key"; value: string };

function tokenizeKey(raw: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /``([\s\S]+?)``|`([^`]+)`/g;
  let last = 0;
  for (const match of raw.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) tokens.push({ kind: "text", value: raw.slice(last, start) });
    tokens.push({ kind: "key", value: match[1] !== undefined ? match[1].trim() : match[2] });
    last = start + match[0].length;
  }
  if (last < raw.length) tokens.push({ kind: "text", value: raw.slice(last) });
  return tokens;
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc?: ControlsDoc;
};

/** Modal cheatsheet rendered from the build-time `docs/controls.md` data. */
export function ControlsDialog({ open, onOpenChange, doc = CONTROLS_DOC }: Props) {
  const [reporting, setReporting] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setReporting(false);
      setSavedId(null);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="gap-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{doc.title}</DialogTitle>
          <DialogDescription className="sr-only">
            Keyboard shortcuts and pointer controls.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <section aria-label="Keyboard" className="grid gap-2">
            <h3 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
              Keyboard
            </h3>
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
              {doc.keyboard.map((item) => (
                <div key={`${item.key}:${item.action}`} className="contents">
                  <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                    {tokenizeKey(item.key).map((token, idx) =>
                      token.kind === "key" ? (
                        <kbd
                          key={idx}
                          className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1.5 font-mono text-xs font-medium text-foreground"
                        >
                          {token.value}
                        </kbd>
                      ) : (
                        <span key={idx}>{token.value}</span>
                      ),
                    )}
                  </dt>
                  <dd className="text-foreground">{item.action}</dd>
                </div>
              ))}
            </dl>
          </section>
          {doc.other.length > 0 && (
            <section aria-label="Other" className="grid gap-2 border-t pt-3">
              <h3 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                Other
              </h3>
              <ul className="grid gap-1.5 text-sm">
                {doc.other.map((item) => (
                  <li key={item.label} className="flex items-baseline justify-between gap-4">
                    <span className="font-medium text-foreground">{item.label}</span>
                    {item.action && <span className="text-right text-muted-foreground">{item.action}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Report an issue" className="grid gap-2 border-t pt-3">
            {!reporting ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {savedId ? `Saved report ${savedId}` : "Something broken?"}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setSavedId(null);
                    setReporting(true);
                  }}
                >
                  Report an issue
                </Button>
              </div>
            ) : (
              <ReportIssueForm
                autoFocus
                onCancel={() => setReporting(false)}
                onSaved={(id) => {
                  setSavedId(id);
                  setReporting(false);
                }}
              />
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
