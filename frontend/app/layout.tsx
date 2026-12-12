import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Matt's VTT",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
