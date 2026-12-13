"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { MapView } from "../map/map-view";
import { Notice } from "../map/notice";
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
  // `undefined` until the first snapshot arrives.
  const [mapId, setMapId] = useState<string | null>();
  const [players, setPlayers] = useState<Player[]>([]);
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    const connected = connectRoom(roomUrl(), {
      onMap: setMapId,
      onPlayers: setPlayers,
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
  }, [reload]);

  const join = useCallback((name: string) => room.current?.join(name), []);

  return (
    <>
      <MapView mapId={mapId} />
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
