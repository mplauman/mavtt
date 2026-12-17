"use client";

import dynamic from "next/dynamic";

export const ClientRoom = dynamic(() => import("./room-view").then((m) => m.RoomView), {
  ssr: false,
});
