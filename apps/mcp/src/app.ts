// De MCP-server als één functie van aanvraag naar antwoord (ADR-021). Alles wat Azure of de database raakt komt als
// afhankelijkheid binnen, zodat de hele keten te testen is met een lokaal sleutelpaar.
//
// Volgorde per aanvraag: Entra-token, tenant-token, module, gebruiksteller (packages/domain, beoordeelToegang). Pas
// daarna krijgt de MCP SDK de aanvraag, zonder de twee tokens. Een weigering heeft geen inhoud: de aanroeper hoort niet
// welke controle faalde; dat staat alleen als redencode in het log.
import {
  beoordeelEntraClaims, beoordeelTenantToken, beoordeelToegang, teltAlsGebruik,
  type EntraOordeel, type EntraVerwachting, type TenantTokenOordeel, type ToegangStappen,
} from "@makelaarscockpit/domain";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { compactVerify, decodeProtectedHeader, type CompactVerifyGetKey, type CryptoKey } from "jose";
import { logMethode, type LogRegel } from "./log";
import { registreerVerkoopKpi, TOOL_VERKOOP_KPI, type KpiBron } from "./tools/verkoop-kpi";

export const MAX_BODY_BYTES = 64_000;
export const TENANT_TOKEN_HEADER = "x-tenant-token";

export type Afhankelijkheden = {
  verwacht: EntraVerwachting;
  /** Publieke sleutels van Entra (JWKS), gekozen op de `kid` van het token. */
  entraSleutel: CompactVerifyGetKey;
  /** Publieke sleutel van het tenant-token voor deze sleutelversie; null als de versie niet bestaat of is uitgeschakeld. */
  tenantSleutel: (kid: string) => Promise<CryptoKey | null>;
  moduleAan: ToegangStappen["moduleAan"];
  telGebruik: ToegangStappen["telGebruik"];
  leesKpi: KpiBron;
  nu: () => Date;
  log: (regel: LogRegel) => void;
};

const JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const KID = /^[A-Za-z0-9_-]{1,64}$/;
const nederlandseDatum = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Amsterdam" });

const leeg = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers });

function leesJson(tekst: string): unknown {
  try {
    return JSON.parse(tekst);
  } catch {
    return undefined;
  }
}

export function maakApp(deps: Afhankelijkheden): { fetch: (request: Request) => Promise<Response> } {
  const seconden = () => Math.floor(deps.nu().getTime() / 1000);

  async function entra(request: Request): Promise<EntraOordeel> {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token || !JWS.test(token)) return { geldig: false, reden: "ongeldig" };
    let claims: unknown;
    try {
      const { payload } = await compactVerify(token, deps.entraSleutel, { algorithms: ["RS256"] });
      claims = leesJson(new TextDecoder().decode(payload));
    } catch {
      return { geldig: false, reden: "ongeldig" };
    }
    return beoordeelEntraClaims(claims, deps.verwacht, seconden());
  }

  async function tenantToken(request: Request): Promise<TenantTokenOordeel> {
    const token = request.headers.get(TENANT_TOKEN_HEADER);
    if (!token || !JWS.test(token)) return { geldig: false, reden: "ongeldig" };
    let kid: unknown;
    try {
      kid = decodeProtectedHeader(token).kid;
    } catch {
      return { geldig: false, reden: "ongeldig" };
    }
    if (typeof kid !== "string" || !KID.test(kid)) return { geldig: false, reden: "ongeldig" };
    // Een storing bij het ophalen van de sleutel is geen oordeel over het token: die gaat als fout door (500).
    const sleutel = await deps.tenantSleutel(kid);
    if (!sleutel) return { geldig: false, reden: "ongeldig" };
    let kop: unknown;
    let claims: unknown;
    try {
      const geverifieerd = await compactVerify(token, sleutel, { algorithms: ["ES256"] });
      kop = geverifieerd.protectedHeader;
      claims = leesJson(new TextDecoder().decode(geverifieerd.payload));
    } catch {
      return { geldig: false, reden: "ongeldig" };
    }
    return beoordeelTenantToken(kop, claims, seconden());
  }

  async function mcp(request: Request, start: number): Promise<Response> {
    const duur = () => deps.nu().getTime() - start;
    const tekst = await request.text();
    const body = tekst.length <= MAX_BODY_BYTES ? leesJson(tekst) : undefined;
    const bruikbaar = typeof body === "object" && body !== null && !Array.isArray(body);
    const methodeRuw = bruikbaar ? (body as { method?: unknown }).method : undefined;
    const methode = logMethode(methodeRuw);

    const toegang = await beoordeelToegang(
      { entra: () => entra(request), tenantToken: () => tenantToken(request), moduleAan: deps.moduleAan, telGebruik: deps.telGebruik },
      { telt: typeof methodeRuw === "string" && teltAlsGebruik(methodeRuw) },
    );
    if (!toegang.toegestaan) {
      deps.log({ gebeurtenis: "geweigerd", status: toegang.status, duur_ms: duur(), methode, reden: toegang.reden });
      return leeg(toegang.status, toegang.status === 401 ? { "www-authenticate": "Bearer" } : {});
    }
    // Pas na de tokens: een aanroeper zonder toegang krijgt altijd 401 en nooit een oordeel over de inhoud.
    // Batches (een lijst aanvragen) worden geweigerd: dan zou één geteld verzoek meerdere toolaanroepen kunnen bevatten.
    if (!bruikbaar) {
      deps.log({ gebeurtenis: "geweigerd", status: 400, duur_ms: duur(), methode, tenant_id: toegang.tenantId, reden: "ongeldige-aanvraag" });
      return leeg(400);
    }

    const isTool = methode === "tools/call";
    let uitkomst: { resultaten: number } | { fout: string } | null = null;
    const handler = createMcpHandler(
      () => {
        const server = new McpServer({ name: "makelaarscockpit", version: "0.1.0" });
        registreerVerkoopKpi(server, {
          tenantId: toegang.tenantId,
          leesKpi: deps.leesKpi,
          vandaag: nederlandseDatum.format(deps.nu()),
          klaar: (u) => { uitkomst = u; },
        });
        return server;
      },
      { responseMode: "json", maxRequestBodySize: MAX_BODY_BYTES, onerror: () => undefined },
    );

    // De SDK krijgt de aanvraag zonder de twee tokens, zodat geen tool of fout ze kan teruggeven.
    const headers = new Headers(request.headers);
    headers.delete("authorization");
    headers.delete(TENANT_TOKEN_HEADER);
    try {
      const antwoord = await handler.fetch(new Request(request.url, { method: "POST", headers, body: tekst }));
      const afgerond = uitkomst as { resultaten: number } | { fout: string } | null;
      deps.log({
        gebeurtenis: afgerond && "fout" in afgerond ? "fout" : "aanroep",
        status: antwoord.status,
        duur_ms: duur(),
        methode,
        tenant_id: toegang.tenantId,
        ...(isTool ? { tool: TOOL_VERKOOP_KPI } : {}),
        ...(afgerond && "resultaten" in afgerond ? { resultaten: afgerond.resultaten } : {}),
        ...(afgerond && "fout" in afgerond ? { reden: afgerond.fout } : {}),
      });
      return antwoord;
    } finally {
      await handler.close().catch(() => undefined);
    }
  }

  return {
    async fetch(request) {
      const start = deps.nu().getTime();
      const pad = new URL(request.url).pathname;
      if (pad === "/health") return request.method === "GET" ? new Response("ok") : leeg(405);
      if (pad !== "/mcp") return leeg(404);
      if (request.method !== "POST") return leeg(405, { allow: "POST" });
      try {
        return await mcp(request, start);
      } catch (fout) {
        deps.log({ gebeurtenis: "fout", status: 500, duur_ms: deps.nu().getTime() - start, methode: "overig", reden: fout instanceof Error ? fout.constructor.name : "onbekend" });
        return leeg(500);
      }
    },
  };
}
