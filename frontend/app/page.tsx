import { ClientMap } from "./map/client-map";
import { ClientNamePrompt } from "./name/client-name-prompt";

export default function Home() {
  return (
    <main>
      <ClientMap />
      <ClientNamePrompt />
    </main>
  );
}
