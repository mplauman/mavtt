import type { Metadata } from "next";

import { ClientAssets } from "./client-assets";

export const metadata: Metadata = {
  title: "Asset Library — Matt's VTT",
};

export default function AssetsPage() {
  return <ClientAssets />;
}
