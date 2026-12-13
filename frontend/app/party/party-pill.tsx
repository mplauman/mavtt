"use client";

import { UsersIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { Player } from "../room/room";

type Props = {
  players: Player[];
};

/**
 * A summary of who's here, like a system tray icon: for now, how many. Opens
 * a flyout listing them. See docs/decisions/2026-12-13-party-pill.md.
 */
export function PartyPill({ players }: Props) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          className="rounded-full shadow-md ring-1 ring-foreground/10"
          aria-label={`Party: ${players.length}`}
        >
          <UsersIcon />
          <span className="tabular-nums">{players.length}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-56">
        {players.length === 0 ? (
          <p className="text-muted-foreground">Nobody yet.</p>
        ) : (
          <ul aria-label="Players" className="grid gap-1">
            {players.map((player) => (
              <li key={player.id} className="truncate">
                {player.name}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
