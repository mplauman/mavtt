import { useEffect, useState } from "react";

export type Tool = "move" | "ruler" | "ping";

export const DEFAULT_TOOL: Tool = "move";

export const RULER_KEY = "r";

export const PING_KEY = "p";

export const DEFAULT_TOOL_KEY = "Escape";

export const typing = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement &&
  (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));

const modified = (event: KeyboardEvent) => event.ctrlKey || event.metaKey || event.altKey;

export function useTool(enabled: boolean = true): { chosen: Tool; active: Tool; choose: (tool: Tool) => void } {
  const [chosen, choose] = useState<Tool>(DEFAULT_TOOL);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || modified(event)) return;
      if (event.key.toLowerCase() === RULER_KEY) setHeld(true);
      else if (event.key.toLowerCase() === PING_KEY && !event.repeat) choose("ping");
      else if (event.key === DEFAULT_TOOL_KEY) choose(DEFAULT_TOOL);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === RULER_KEY) setHeld(false);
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
  }, [enabled]);

  return { chosen, active: enabled && held ? "ruler" : chosen, choose };
}
