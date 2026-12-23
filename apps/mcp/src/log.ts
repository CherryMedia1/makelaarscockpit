// Eén logregel per aanvraag, met alleen de velden uit ADR-021 punt 8: toolnaam, tenant, duur, aantal resultaten en de
// uitkomst. Nooit de vraag, het antwoord, headers, tokens of foutteksten: die kunnen persoonsgegevens bevatten.

export type LogRegel = {
  gebeurtenis: "aanroep" | "geweigerd" | "fout";
  /** HTTP-status van het antwoord. */
  status: number;
  duur_ms: number;
  /** MCP-methode uit een vaste lijst, anders "overig". */
  methode: string;
  tool?: string;
  tenant_id?: string;
  /** Aantal resultaten van een toolaanroep. */
  resultaten?: number;
  /** Redencode bij een weigering, of de naam van de foutklasse bij een fout. */
  reden?: string;
};

const VELDEN = ["gebeurtenis", "status", "duur_ms", "methode", "tool", "tenant_id", "resultaten", "reden"] as const;
const METHODEN = ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call", "server/discover"];

/** Methoden komen van de aanroeper; alleen bekende namen komen in het log. */
export function logMethode(methode: unknown): string {
  return typeof methode === "string" && METHODEN.includes(methode) ? methode : "overig";
}

/** Zet een regel om naar JSON met alleen de toegestane velden, ook als er per ongeluk meer in zit. */
export function logTekst(regel: LogRegel): string {
  const schoon: Record<string, unknown> = {};
  for (const veld of VELDEN) if (regel[veld] !== undefined) schoon[veld] = regel[veld];
  return JSON.stringify(schoon);
}

export function schrijfLog(regel: LogRegel): void {
  console.log(logTekst(regel));
}
