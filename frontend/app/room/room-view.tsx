"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { type Point } from "../map/camera";
import { MapView } from "../map/map-view";
import { Notice } from "../map/notice";
import { type Ripple, activeRipples } from "../map/ripple";
import { NamePrompt } from "../name/name-prompt";
import { PartyPill } from "../party/party-pill";
import { type Player, type Room, type RoomStatus, connectRoom, roomUrl } from "./room";

const RELOADED_KEY = "mavtt:reloaded-for-protocol";

/**
 * Reloads to pick up a frontend that speaks `serverVersion`, unless this tab
 * already tried that once (a reload that changes nothing would loop forever).
 */
function reloadForProtocol(serverVersion: number, reload: () => void): boolean {
  if (sessionStorage.getItem(RELOADED_KEY) === String(serverVersion)) {
    return false;
  }
  sessionStorage.setItem(RELOADED_KEY, String(serverVersion));
  reload();
  return true;
}

const reloadPage = () => window.location.reload();

type Props = {
  /** Reloads the page; replaceable for tests. */
  reload?: () => void;
};

/**
 * The room: its map, the surfaces over it, and the name prompt, all kept in
 * step with the server over one connection.
 */
export function RoomView({ reload = reloadPage }: Props) {
  const room = useRef<Room | null>(null);
  const currentMap = useRef<string | null | undefined>(undefined);
  const nextRipple = useRef(1);
  // `undefined` until the first snapshot arrives.
  const [mapId, setMapId] = useState<string | null>();
  const [players, setPlayers] = useState<Player[]>([]);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [outdated, setOutdated] = useState(false);

  const addRipple = useCallback((point: Point) => {
    const now = performance.now();
    setRipples((prev) => [
      ...activeRipples(prev, now),
      { id: nextRipple.current++, x: point.x, y: point.y, startedAt: now },
    ]);
  }, []);

  useEffect(() => {
    const connected = connectRoom(roomUrl(), {
      onMap: (id) => {
        if (currentMap.current !== id) {
          currentMap.current = id;
          setMapId(id);
          setRipples([]);
        }
      },
      onPlayers: setPlayers,
      onRipple: addRipple,
      onStatus: setStatus,
      onIncompatible: (serverVersion) => {
        if (!reloadForProtocol(serverVersion, reload)) {
          setOutdated(true);
        }
      },
    });
    room.current = connected;
    return () => {
      connected.stop();
      room.current = null;
    };
  }, [reload, addRipple]);

  const join = useCallback((name: string) => room.current?.join(name), []);

  const sendRipple = useCallback(
    (point: Point) => {
      if (mapId === undefined) return;
      addRipple(point);
      room.current?.ripple(point);
    },
    [mapId, addRipple],
  );

  const pruneRipples = useCallback((now: number) => {
    setRipples((prev) => {
      const next = activeRipples(prev, now);
      return next.length === prev.length ? prev : next;
    });
  }, []);

  return (
    <>
      <MapView
        mapId={mapId}
        ripples={ripples}
        onRipple={sendRipple}
        onExpireRipples={pruneRipples}
      />
      {/* Clicks fall through to the map except on the surfaces themselves. */}
      <div className="pointer-events-none fixed inset-0">
        <div className="pointer-events-auto absolute top-3 left-3 flex flex-col items-start gap-2">
          <PartyPill players={players} />
        </div>
        {status === "reconnecting" && <Notice corner>Reconnecting…</Notice>}
        {outdated && <Notice alert>This page is out of date. Refresh to update it.</Notice>}
      </div>
      <NamePrompt onName={join} />
    </>
  );
}
