// De tool verkoop_kpi: kerncijfers over een periode, alleen aggregaten (ADR-021, punt 6). De tenant komt uit het
// tenant-token van de aanvraag en staat vast voordat het model iets invult; uit de invoer wordt alleen `periode` gelezen.
import { leesPeriode, PERIODE_UITLEG, verkoopKpi, type Doel, type KpiRegel } from "@makelaarscockpit/domain";
import { fromJsonSchema, type McpServer } from "@modelcontextprotocol/server";

export const TOOL_VERKOOP_KPI = "verkoop_kpi";

export type KpiBron = (tenantId: string, jaar: number) => Promise<{ regels: KpiRegel[]; doelen: Doel[] }>;

export type ToolContext = {
  tenantId: string;
  leesKpi: KpiBron;
  /** Vandaag als 'JJJJ-MM-DD' in Nederlandse tijd. */
  vandaag: string;
  /** Wordt aangeroepen met het aantal resultaten, of met de naam van de foutklasse als de aanroep mislukt. */
  klaar: (uitkomst: { resultaten: number } | { fout: string }) => void;
};

const tekst = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });

export function registreerVerkoopKpi(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    TOOL_VERKOOP_KPI,
    {
      title: "Kerncijfers verkoop",
      description:
        `Geeft de kerncijfers van het eigen kantoor over een periode: aantal verkochte woningen, omzet excl. btw (in de maand van passeren), ` +
        `verkochte omzet excl. btw (in de maand van verkoop), de doelstelling en dezelfde periode een jaar eerder. Alleen totalen, geen woningen of personen. ` +
        `De parameter ${PERIODE_UITLEG}.`,
      inputSchema: fromJsonSchema<Record<string, unknown>>({
        type: "object",
        properties: { periode: { type: "string", description: PERIODE_UITLEG } },
        required: ["periode"],
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (invoer) => {
      const gelezen = leesPeriode(invoer, ctx.vandaag);
      if (!gelezen.geldig) {
        ctx.klaar({ resultaten: 0 });
        return tekst(gelezen.melding, true);
      }
      try {
        const { regels, doelen } = await ctx.leesKpi(ctx.tenantId, gelezen.periode.jaar);
        const kpi = verkoopKpi(regels, doelen, gelezen.periode);
        ctx.klaar({ resultaten: 1 });
        return tekst(JSON.stringify(kpi));
      } catch (fout) {
        // Geen fouttekst naar het model of het log: die kan gegevens uit de database bevatten.
        ctx.klaar({ fout: fout instanceof Error ? fout.constructor.name : "onbekend" });
        return tekst("De cijfers zijn nu niet beschikbaar. Probeer het later opnieuw.", true);
      }
    },
  );
}
