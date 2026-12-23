// Oordeel over de claims van een Entra-token waarmee een aanroeper zich bij de MCP-server meldt (ADR-021, punt 2).
// De handtekening wordt elders gecontroleerd (apps/mcp); deze functie krijgt alleen claims uit een token met een geldige
// handtekening en beslist of de uitgever, de audience, de geldigheid, de aanroeper en de rol kloppen.

export type EntraVerwachting = {
  /** De eigen Entra-organisatie; tokens uit een andere organisatie worden geweigerd. */
  tenantId: string;
  /** Toegestane waarden van `aud`: het appId van de MCP-API en eventueel de Application ID URI. */
  audiences: readonly string[];
  /** Client-id's die mogen aanroepen. Leeg betekent: alles weigeren. */
  toegestaneClients: readonly string[];
  /** App-rol die in `roles` moet staan. */
  rol: string;
};

export type EntraReden = "ongeldig" | "verkeerde-uitgever" | "verkeerde-audience" | "verlopen" | "nog-niet-geldig" | "client-niet-toegestaan" | "rol-ontbreekt";
export type EntraOordeel = { geldig: true; client: string } | { geldig: false; reden: EntraReden };

/** Speling voor klokverschil bij `nbf`, in seconden. Voor `exp` geldt geen speling. */
export const ENTRA_SPELING_SECONDEN = 60;

const isObject = (w: unknown): w is Record<string, unknown> => typeof w === "object" && w !== null && !Array.isArray(w);
const gelijk = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** `nu` in seconden sinds 1970, net als `exp` en `nbf`. */
export function beoordeelEntraClaims(claims: unknown, verwacht: EntraVerwachting, nu: number): EntraOordeel {
  const weiger = (reden: EntraReden): EntraOordeel => ({ geldig: false, reden });
  if (!isObject(claims) || typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) return weiger("ongeldig");

  // v2-tokens noemen de aanroeper `azp`, v1-tokens `appid`. De uitgever bepaalt welke van de twee telt, zodat een
  // token niet met de claim van de andere versie langs de allowlist kan.
  const tid = verwacht.tenantId.toLowerCase();
  const versie = claims.iss === `https://login.microsoftonline.com/${tid}/v2.0` ? 2 : claims.iss === `https://sts.windows.net/${tid}/` ? 1 : null;
  if (versie === null || typeof claims.tid !== "string" || !gelijk(claims.tid, tid)) return weiger("verkeerde-uitgever");

  if (typeof claims.aud !== "string" || !verwacht.audiences.some((a) => a !== "" && gelijk(a, claims.aud as string))) return weiger("verkeerde-audience");
  if (claims.exp <= nu) return weiger("verlopen");
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > nu + ENTRA_SPELING_SECONDEN)) return weiger("nog-niet-geldig");

  const client = versie === 2 ? claims.azp : claims.appid;
  if (typeof client !== "string" || client === "" || !verwacht.toegestaneClients.some((c) => gelijk(c, client))) return weiger("client-niet-toegestaan");
  if (!Array.isArray(claims.roles) || !claims.roles.includes(verwacht.rol)) return weiger("rol-ontbreekt");

  return { geldig: true, client: client.toLowerCase() };
}
