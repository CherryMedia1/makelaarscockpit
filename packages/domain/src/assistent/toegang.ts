// De volgorde waarin de MCP-server een aanvraag beoordeelt (ADR-021): eerst het Entra-token, dan het tenant-token, dan
// of de module voor die tenant aan staat, en als laatste de gebruiksteller per token. Een stap die weigert stopt de
// keten: zonder geldig Entra-token wordt het tenant-token niet bekeken, en zonder twee geldige tokens wordt de
// database niet geraakt. De stappen zelf (handtekeningen, database) levert de aanroeper aan.
import type { EntraOordeel, EntraReden } from "./entra-claims";
import type { TenantTokenOordeel, TenantTokenReden } from "./tenant-token";

/** Hoe vaak één tenant-token een tool mag aanroepen. Foundry hergebruikt het token binnen één vraag (ADR-021, punt 7). */
export const MAX_AANROEPEN_PER_TOKEN = 5;

export type ToegangStappen = {
  entra: () => Promise<EntraOordeel>;
  tenantToken: () => Promise<TenantTokenOordeel>;
  moduleAan: (tenantId: string) => Promise<boolean>;
  /** Verhoogt de teller voor dit token atomair en geeft de nieuwe stand, of "andere-tenant" als de jti al bij een andere tenant hoort. */
  telGebruik: (tenantId: string, jti: string, exp: number) => Promise<number | "andere-tenant">;
};

export type ToegangReden = `entra:${EntraReden}` | `tenant-token:${TenantTokenReden}` | "module-uit" | "jti-van-andere-tenant" | "te-vaak-gebruikt";

export type ToegangUitkomst =
  | { toegestaan: true; tenantId: string; userId: string; client: string; /** Stand van de teller; null als deze aanvraag niet telt. */ gebruik: number | null }
  | { toegestaan: false; status: 401 | 403 | 429; reden: ToegangReden };

/** Alleen een toolaanroep geeft gegevens terug en telt dus mee; `initialize`, `tools/list` en meldingen niet. */
export function teltAlsGebruik(mcpMethode: string): boolean {
  return mcpMethode === "tools/call";
}

export async function beoordeelToegang(stappen: ToegangStappen, aanvraag: { telt: boolean }): Promise<ToegangUitkomst> {
  const entra = await stappen.entra();
  if (!entra.geldig) return { toegestaan: false, status: 401, reden: `entra:${entra.reden}` };

  const token = await stappen.tenantToken();
  if (!token.geldig) return { toegestaan: false, status: 401, reden: `tenant-token:${token.reden}` };

  if (!(await stappen.moduleAan(token.tenantId))) return { toegestaan: false, status: 403, reden: "module-uit" };

  let gebruik: number | null = null;
  if (aanvraag.telt) {
    const stand = await stappen.telGebruik(token.tenantId, token.jti, token.exp);
    if (stand === "andere-tenant") return { toegestaan: false, status: 401, reden: "jti-van-andere-tenant" };
    if (!Number.isInteger(stand) || stand < 1 || stand > MAX_AANROEPEN_PER_TOKEN) return { toegestaan: false, status: 429, reden: "te-vaak-gebruikt" };
    gebruik = stand;
  }
  return { toegestaan: true, tenantId: token.tenantId, userId: token.userId, client: entra.client, gebruik };
}
