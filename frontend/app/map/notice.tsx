import { cn } from "cn";

type Props = {
  children: React.ReactNode;
  alert?: boolean;
  top?: boolean;
};

export function Notice({ children, alert = false, top = false }: Props) {
  return (
    <p
      role={alert ? "alert" : "status"}
      className={cn(
        "pointer-events-none absolute rounded-lg bg-popover/90 px-5 py-3 text-sm shadow-md ring-1 ring-foreground/10",
        alert ? "text-destructive" : "text-popover-foreground",
        top ? "top-3 left-1/2 -translate-x-1/2" : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2",
      )}
    >
      {children}
    </p>
  );
}
