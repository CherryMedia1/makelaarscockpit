import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Wisselt tussen de lijst met leads en het pijplijnbord. */
export function LeadTabs({ actief }: { actief: "overzicht" | "bord" }) {
  return (
    <div className="flex gap-2" role="tablist" aria-label="Weergave">
      <Button asChild variant={actief === "overzicht" ? "secondary" : "ghost"}><Link href="/leads" role="tab" aria-selected={actief === "overzicht"}>Overzicht</Link></Button>
      <Button asChild variant={actief === "bord" ? "secondary" : "ghost"}><Link href="/leads/pijplijn" role="tab" aria-selected={actief === "bord"}>Pijplijnbord</Link></Button>
    </div>
  );
}
