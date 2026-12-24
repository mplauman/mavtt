import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { tokenImageUrl } from "../api";
import type { Placed, TokenMove, TokenSummary } from "../room/room";
import { type Tool, typing } from "../tools/tools";
import { type Camera, type Point, mapToScreen } from "./camera";
import { type FogPoint, type FogState, type FogStroke, isFootprintCovered, simplifyPath } from "./fog";
import { type Grid } from "./grid";
import { type DrawnToken, type Keys } from "./map-canvas";
import { type TokenShape, footprintCorners, onFootprint, placedMatrix, touchesRect } from "./placed";
import { type Ruler, rulerLabel } from "./ruler";

export const DELETE_KEYS = ["Delete", "Backspace"];
export const TOGGLE_HIDDEN_KEY = "h";

type HeldToken = {
  id: string;
  start: Point;
  grip: Point;
  shift: boolean;
  group: { id: string; from: Point }[];
  moves: TokenMove[] | null;
};

type UseMapInteractionOptions = {
  mapId: string | null | undefined;
  shown: boolean;
  grid: Grid | null;
  tokens: TokenSummary[];
  placed: Placed[];
  getCameraScale: () => number;
  cameraState: Camera | null;
  tool: Tool;
  locked: boolean;
  dragging: boolean;
  pullHere: boolean;
  canSeeHidden: boolean;
  canEditFog: boolean;
  fog: FogState;
  fogReveal: boolean;
  fogRadius: number;
  onRipple?: (point: Point) => void;
  onPullHere?: (at: Point, scale: number) => void;
  onMoveTokens?: (moves: TokenMove[], done: boolean) => void;
  onRemoveTokens?: (placedIds: string[]) => void;
  onSetTokensHidden?: (placedIds: string[], hidden: boolean) => void;
  onAddFogStroke?: (stroke: { reveal: boolean; radius: number; points: FogPoint[] }) => void;
};

/** Manages map pointer gestures, token visibility/selection, fog brush strokes, and keyboard shortcuts. */
export function useMapInteraction({
  mapId,
  shown,
  grid,
  tokens,
  placed,
  getCameraScale,
  cameraState,
  tool,
  locked,
  dragging,
  pullHere,
  canSeeHidden,
  canEditFog,
  fog,
  fogReveal,
  fogRadius,
  onRipple,
  onPullHere,
  onMoveTokens,
  onRemoveTokens,
  onSetTokensHidden,
  onAddFogStroke,
}: UseMapInteractionOptions) {
  const held = useRef<HeldToken | null>(null);

  const [ruler, setRuler] = useState<Ruler | null>(null);
  const [marquee, setMarquee] = useState<Ruler | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draftStroke, setDraftStroke] = useState<FogStroke | null>(null);
  const [brushAt, setBrushAt] = useState<Point | null>(null);

  const look = useCallback(
    (p: Placed): { shape: TokenShape; imageId: string } | null => {
      const token = tokens.find((t) => t.id === p.tokenId);
      const variant = token?.variants.find((v) => v.id === p.variantId);
      if (!token || !variant) return null;
      return { shape: { width: token.width, height: token.height, transform: variant.transform }, imageId: variant.imageId };
    },
    [tokens],
  );

  const tokenShape = useCallback(
    (p: Placed) => {
      const shape = look(p)?.shape;
      return grid && shape && placedMatrix(grid.transform, shape, p) ? shape : null;
    },
    [grid, look],
  );

  const visiblePlaced = useMemo(() => {
    if (canSeeHidden) return placed;
    return placed.filter((p) => {
      if (p.hidden) return false;
      if (!fog.filled && fog.strokes.length === 0) return true;
      const shape = tokenShape(p);
      if (!shape || !grid) return true;
      const corners = footprintCorners(grid.transform, shape, p);
      return !corners || !isFootprintCovered(fog, corners);
    });
  }, [canSeeHidden, placed, fog, tokenShape, grid]);

  const [selection, setSelection] = useState<{ mapId: string | null | undefined; ids: string[] }>({
    mapId,
    ids: [],
  });
  const selected = useMemo(
    () => (selection.mapId === mapId ? selection.ids.filter((id) => visiblePlaced.some((p) => p.id === id)) : []),
    [selection, mapId, visiblePlaced],
  );
  const select = (ids: string[]) => setSelection({ mapId, ids });

  const grab = (at: Point, keys: Keys) => {
    if (!shown || !grid) return false;
    if (tool === "ping" || pullHere) return false;
    if (tool === "fog" && canEditFog) {
      setBrushAt(at);
      setDraftStroke({
        id: "draft",
        reveal: keys.shift ? !fogReveal : fogReveal,
        radius: fogRadius,
        points: [at],
      });
      return true;
    }
    if (tool === "ruler") {
      setRuler({ from: at, to: at });
      return true;
    }
    const hit = visiblePlaced.findLast((p) => {
      const token = tokenShape(p);
      return token && onFootprint(grid.transform, token, p, at);
    });
    if (hit) {
      held.current = { id: hit.id, start: { x: hit.x, y: hit.y }, grip: at, shift: keys.shift, group: [], moves: null };
      return true;
    }
    if (keys.shift) {
      setMarquee({ from: at, to: at });
      return true;
    }
    return false;
  };

  const drag = (at: Point) => {
    if (draftStroke) {
      setBrushAt(at);
      setDraftStroke((prev) => {
        if (!prev) return null;
        const last = prev.points[prev.points.length - 1];
        const minStep = Math.max(2, prev.radius * 0.15);
        if (last && Math.hypot(at.x - last.x, at.y - last.y) < minStep) return prev;
        return { ...prev, points: [...prev.points, at] };
      });
      return;
    }
    const token = held.current;
    if (token) {
      if (!token.moves) {
        const ids = selected.includes(token.id) ? selected : token.shift ? [...selected, token.id] : [token.id];
        if (ids !== selected) select(ids);
        token.group = visiblePlaced.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, from: { x: p.x, y: p.y } }));
      }
      const dx = at.x - token.grip.x;
      const dy = at.y - token.grip.y;
      token.moves = token.group.map((g) => ({ placedId: g.id, at: { x: g.from.x + dx, y: g.from.y + dy } }));
      setRuler({ from: token.start, to: { x: token.start.x + dx, y: token.start.y + dy } });
      onMoveTokens?.(token.moves, false);
      return;
    }
    setMarquee((m) => m && { from: m.from, to: at });
    setRuler((r) => r && { from: r.from, to: at });
  };

  const release = () => {
    if (draftStroke) {
      const points = simplifyPath(draftStroke.points, Math.max(1, draftStroke.radius * 0.08));
      onAddFogStroke?.({ reveal: draftStroke.reveal, radius: draftStroke.radius, points });
      setDraftStroke(null);
      return;
    }
    const token = held.current;
    held.current = null;
    if (token?.moves) onMoveTokens?.(token.moves, true);
    else if (token && token.shift) {
      select(selected.includes(token.id) ? selected.filter((id) => id !== token.id) : [...selected, token.id]);
    } else if (token) select([token.id]);
    if (marquee && grid) {
      const touched = visiblePlaced.filter((p) => {
        const shape = tokenShape(p);
        const corners = shape && footprintCorners(grid.transform, shape, p);
        return corners && touchesRect(corners, marquee.from, marquee.to);
      });
      select([...new Set([...selected, ...touched.map((p) => p.id)])]);
    }
    setMarquee(null);
    setRuler(null);
  };

  const hover = useCallback(
    (at: Point | null) => {
      if (tool === "fog" && canEditFog && shown && !locked && !dragging) {
        setBrushAt(at);
      } else {
        setBrushAt(null);
      }
      if (!at || !canSeeHidden || !shown || !grid || locked || dragging || tool !== "move") {
        setHoveredId(null);
        return;
      }
      const hit = visiblePlaced.findLast((p) => {
        const token = tokenShape(p);
        return token && onFootprint(grid.transform, token, p, at);
      });
      setHoveredId(hit?.id ?? null);
    },
    [canEditFog, canSeeHidden, shown, grid, locked, dragging, tool, visiblePlaced, tokenShape],
  );

  useEffect(() => {
    if (locked || selected.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (DELETE_KEYS.includes(event.key)) {
        event.preventDefault();
        onRemoveTokens?.(selected);
        return;
      }
      if (canSeeHidden && event.key.toLowerCase() === TOGGLE_HIDDEN_KEY && !event.repeat) {
        event.preventDefault();
        const targets = visiblePlaced.filter((p) => selected.includes(p.id));
        if (targets.length === 0) return;
        onSetTokensHidden?.(
          targets.map((p) => p.id),
          targets.some((p) => !p.hidden),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [locked, selected, canSeeHidden, visiblePlaced, onRemoveTokens, onSetTokensHidden]);

  const tap = (at: Point, keys: Keys) => {
    if (pullHere) {
      onPullHere?.(at, getCameraScale());
      return;
    }
    if (tool === "ping") {
      onRipple?.(at);
      return;
    }
    if (tool === "fog") return;
    if (!keys.shift) select([]);
  };

  const outlines = useMemo(() => {
    if (!shown || !grid) return [];
    return selected.flatMap((id) => {
      const p = visiblePlaced.find((q) => q.id === id);
      const shape = p && look(p)?.shape;
      const corners = p && shape && footprintCorners(grid.transform, shape, p);
      return corners ? [corners] : [];
    });
  }, [shown, grid, selected, visiblePlaced, look]);

  const measured = useMemo(() => {
    const label = shown && grid && ruler && rulerLabel(grid, ruler);
    return label && ruler ? { ...ruler, label } : null;
  }, [shown, grid, ruler]);

  const drawn = useMemo<DrawnToken[]>(() => {
    if (!shown || !grid) return [];
    return visiblePlaced.flatMap((p) => {
      const found = look(p);
      const matrix = found && placedMatrix(grid.transform, found.shape, p);
      return found && matrix ? [{ id: p.id, src: tokenImageUrl(found.imageId), matrix, hidden: p.hidden }] : [];
    });
  }, [shown, grid, visiblePlaced, look]);

  const tokenActions = useMemo(() => {
    if (!canSeeHidden || !shown || !grid || !cameraState || locked || dragging || tool !== "move") return [];
    const ids = [...new Set([...(hoveredId ? [hoveredId] : []), ...selected])];
    return ids.flatMap((id) => {
      const p = visiblePlaced.find((q) => q.id === id);
      const shape = p && look(p)?.shape;
      const corners = p && shape && footprintCorners(grid.transform, shape, p);
      if (!p || !corners) return [];
      const screen = corners.map((c) => mapToScreen(cameraState, c));
      return [
        {
          id: p.id,
          hidden: p.hidden,
          left: Math.max(...screen.map((c) => c.x)),
          top: Math.min(...screen.map((c) => c.y)),
        },
      ];
    });
  }, [canSeeHidden, shown, grid, cameraState, locked, dragging, tool, hoveredId, selected, visiblePlaced, look]);

  const renderedFog = useMemo(
    () => (draftStroke ? { filled: fog.filled, strokes: [...fog.strokes, draftStroke] } : fog),
    [fog, draftStroke],
  );

  const fogBrush =
    tool === "fog" && canEditFog && shown
      ? { radius: fogRadius, reveal: draftStroke?.reveal ?? fogReveal, at: brushAt }
      : null;

  const clearHovered = (id: string) => {
    if (hoveredId === id) setHoveredId(null);
  };

  const toggleTokenHidden = (id: string, hidden: boolean) => {
    const targets = selected.includes(id) ? selected : [id];
    onSetTokensHidden?.(targets, !hidden);
  };

  return {
    grab,
    drag,
    release,
    hover,
    tap,
    marquee,
    outlines,
    measured,
    drawn,
    tokenActions,
    renderedFog,
    fogBrush,
    clearHovered,
    toggleTokenHidden,
  };
}
