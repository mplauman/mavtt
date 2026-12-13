import { cn } from "cn";

type Props = {
  children: React.ReactNode;
  /** An error, announced right away; otherwise a polite status update. */
  alert?: boolean;
  /** Out of the way in the top corner, rather than centred. */
  corner?: boolean;
};

/** A short message floating over the map; clicks pass through to it. */
export function Notice({ children, alert = false, corner = false }: Props) {
  return (
    <p
      role={alert ? "alert" : "status"}
      className={cn(
        "pointer-events-none absolute rounded-lg bg-popover/90 px-5 py-3 text-sm shadow-md ring-1 ring-foreground/10",
        alert ? "text-destructive" : "text-popover-foreground",
        corner ? "top-3 right-3" : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2",
      )}
    >
      {children}
    </p>
  );
}
