import { useEffect, useState } from "react";

export type Tool = "move" | "ruler" | "fog";

export const DEFAULT_TOOL: Tool = "move";

export const RULER_KEY = "r";

export const FOG_KEY = "f";

export const FOG_SHRINK_KEY = "a";

export const FOG_GROW_KEY = "q";

export const FOG_PREVIEW_MS = 900;

export const PLAYER_PEEK_KEY = "c";

export const DEFAULT_TOOL_KEY = "Escape";

export const typing = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement &&
  (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));

const modified = (event: KeyboardEvent) => event.ctrlKey || event.metaKey || event.altKey;

type HeldTool = { tool: "ruler" } | { tool: "fog"; reveal: boolean };

export function useTool(
  enabled: boolean = true,
  fogEnabled: boolean = false,
): { chosen: Tool; active: Tool; fogReveal: boolean; choose: (tool: Tool) => void } {
  const [chosen, choose] = useState<Tool>(DEFAULT_TOOL);
  const [held, setHeld] = useState<HeldTool | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || modified(event)) return;
      const key = event.key.toLowerCase();
      if (event.key === DEFAULT_TOOL_KEY) {
        setHeld(null);
        choose(DEFAULT_TOOL);
      } else if (key === RULER_KEY) {
        setHeld((curr) => curr ?? { tool: "ruler" });
      } else if (fogEnabled && key === FOG_KEY) {
        const reveal = !event.shiftKey;
        setHeld((curr) => curr ?? { tool: "fog", reveal });
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === RULER_KEY) {
        setHeld((curr) => (curr?.tool === "ruler" ? null : curr));
      } else if (key === FOG_KEY) {
        setHeld((curr) => (curr?.tool === "fog" ? null : curr));
      }
    };
    const onBlur = () => setHeld(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      setHeld(null);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [enabled, fogEnabled]);

  const effectiveChosen = chosen === "fog" && !fogEnabled ? DEFAULT_TOOL : chosen;
  const effectiveHeld = held?.tool === "fog" && !fogEnabled ? null : held;
  const active = enabled && effectiveHeld ? effectiveHeld.tool : effectiveChosen;
  const fogReveal = effectiveHeld?.tool === "fog" ? effectiveHeld.reveal : true;
  return { chosen: effectiveChosen, active, fogReveal, choose };
}

/** Tracks whether a momentary hold key is pressed while `enabled` and not typing. */
export function useHoldKey(targetKey: string, enabled: boolean = true): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || modified(event) || event.repeat) return;
      if (event.key.toLowerCase() === targetKey) setHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === targetKey) setHeld(false);
    };
    const onBlur = () => setHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      setHeld(false);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [targetKey, enabled]);

  return enabled && held;
}
