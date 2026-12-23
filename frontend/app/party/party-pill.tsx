"use client";

import { LocateFixedIcon, UsersIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { Player } from "../room/room";

type Props = {
  players: Player[];
  onPullPlayer?: (playerId: string) => void;
};

const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export function PartyPill({ players, onPullPlayer }: Props) {
  const sorted = players.toSorted((a, b) => byName.compare(a.name, b.name));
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
            {sorted.map((player) => (
              <li key={player.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{player.name}</span>
                {onPullPlayer && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Pull ${player.name}`}
                    title="Pull to my view"
                    onClick={() => onPullPlayer(player.id)}
                  >
                    <LocateFixedIcon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
