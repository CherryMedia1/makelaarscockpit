import { describe, expect, it } from "vitest";
import { CompactSign, generateKeyPair, type CryptoKey } from "jose";
import type { KpiRegel } from "@makelaarscockpit/domain";
import { maakApp, type Afhankelijkheden } from "./app";
import { logTekst, type LogRegel } from "./log";

const TID = "11111111-1111-4111-8111-111111111111";
const API = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ANDERE_TENANT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JTI = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NU = new Date("2026-12-23T10:00:00Z");
const nu = Math.floor(NU.getTime() / 1000);

const entra = await generateKeyPair("RS256");
const vreemdEntra = await generateKeyPair("RS256");
const tenant = await generateKeyPair("ES256");
const vreemdTenant = await generateKeyPair("ES256");

const teken = (claims: object, sleutel: CryptoKey, kop: { alg: string; kid?: string }) =>
  new CompactSign(new TextEncoder().encode(JSON.stringify(claims))).setProtectedHeader(kop).sign(sleutel);

const entraToken = (o: Record<string, unknown> = {}, sleutel: CryptoKey = entra.privateKey) =>
  teken({ iss: `https://login.microsoftonline.com/${TID}/v2.0`, aud: API, tid: TID, azp: CLIENT, exp: nu + 600, nbf: nu - 60, roles: ["Mcp.Aanroepen"], ...o }, sleutel, { alg: "RS256", kid: "entra-1" });
const tenantToken = (o: Record<string, unknown> = {}, sleutel: CryptoKey = tenant.privateKey, kid = "v1") =>
  teken({ tenant_id: TENANT, user_id: USER, exp: nu + 300, jti: JTI, ...o }, sleutel, { alg: "ES256", kid });

const regel: KpiRegel = { soort: "koop", aandeel: 1, verkoopdatum: "2026-01-10", omzetMaand: "2026-02-01", verkoopprijs: 121000, courtage: { soort: "vast", bedrag: 1210 }, opstartnota: 0 };

function opzet(o: Partial<Afhankelijkheden> & { teller?: number | "andere-tenant" } = {}) {
  const log: LogRegel[] = [];
  const gedaan: string[] = [];
  const app = maakApp({
    verwacht: { tenantId: TID, audiences: [API], toegestaneClients: [CLIENT], rol: "Mcp.Aanroepen" },
    entraSleutel: async () => entra.publicKey,
    tenantSleutel: async (kid) => { gedaan.push(`sleutel:${kid}`); return kid === "v1" ? tenant.publicKey : null; },
    moduleAan: async (t) => { gedaan.push(`module:${t}`); return true; },
    telGebruik: async (t, jti) => { gedaan.push(`teller:${t}:${jti}`); return o.teller ?? 1; },
    leesKpi: async (t, jaar) => { gedaan.push(`kpi:${t}:${jaar}`); return { regels: [regel], doelen: [] }; },
    nu: () => NU,
    log: (r) => log.push(r),
    ...o,
  });
  return { app, log, gedaan };
}

const aanvraag = async (body: unknown, tokens: { entra?: string | null; tenant?: string | null } = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const e = tokens.entra === undefined ? await entraToken() : tokens.entra;
  const t = tokens.tenant === undefined ? await tenantToken() : tokens.tenant;
  if (e) headers.authorization = `Bearer ${e}`;
  if (t) headers["x-tenant-token"] = t;
  return new Request("http://mcp.test/mcp", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
};
const lijst = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const roep = (args: unknown) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "verkoop_kpi", arguments: args } });

/** Leest het JSON-RPC-antwoord, ook als de SDK het als server-sent event verstuurt. */
async function antwoord(r: Response): Promise<{ result?: Record<string, unknown>; error?: unknown }> {
  const tekst = await r.text();
  const data = tekst.startsWith("{") ? tekst : tekst.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
  return JSON.parse(data);
}

describe("paden en methoden", () => {
  it("antwoordt op /health zonder tokens en weigert andere paden", async () => {
    const { app } = opzet();
    expect((await app.fetch(new Request("http://mcp.test/health"))).status).toBe(200);
    expect((await app.fetch(new Request("http://mcp.test/"))).status).toBe(404);
    expect((await app.fetch(new Request("http://mcp.test/mcp"))).status).toBe(405);
  });
});

describe("toegang", () => {
  it("geeft zonder tokens een 401 zonder inhoud en raakt niets aan", async () => {
    const { app, gedaan, log } = opzet();
    const r = await app.fetch(await aanvraag(lijst, { entra: null, tenant: null }));
    expect(r.status).toBe(401);
    expect(await r.text()).toBe("");
    expect(gedaan).toEqual([]);
    expect(log).toEqual([{ gebeurtenis: "geweigerd", status: 401, duur_ms: 0, methode: "tools/list", reden: "entra:ongeldig" }]);
  });

  it("geeft met alleen een Entra-token een 401 en raakt de database niet", async () => {
    const { app, gedaan, log } = opzet();
    const r = await app.fetch(await aanvraag(lijst, { tenant: null }));
    expect(r.status).toBe(401);
    expect(gedaan).toEqual([]);
    expect(log[0]!.reden).toBe("tenant-token:ongeldig");
  });

  it("weigert een Entra-token met een handtekening van een andere sleutel, zonder het tenant-token te bekijken", async () => {
    const { app, gedaan, log } = opzet();
    const r = await app.fetch(await aanvraag(lijst, { entra: await entraToken({}, vreemdEntra.privateKey) }));
    expect(r.status).toBe(401);
    expect(gedaan).toEqual([]);
    expect(log[0]!.reden).toBe("entra:ongeldig");
  });

  it("weigert een Entra-token van een client die niet op de allowlist staat", async () => {
    const { app, log } = opzet();
    expect((await app.fetch(await aanvraag(lijst, { entra: await entraToken({ azp: "44444444-4444-4444-8444-444444444444" }) }))).status).toBe(401);
    expect(log[0]!.reden).toBe("entra:client-niet-toegestaan");
  });

  it("weigert een tenant-token met een verkeerde handtekening, een onbekende sleutelversie of een verlopen exp", async () => {
    for (const [token, reden] of [
      [await tenantToken({}, vreemdTenant.privateKey), "tenant-token:ongeldig"],
      [await tenantToken({}, tenant.privateKey, "v2"), "tenant-token:ongeldig"],
      [await tenantToken({ exp: nu - 1 }), "tenant-token:verlopen"],
      [await tenantToken({ exp: nu + 3600 }), "tenant-token:te-lang-geldig"],
      [await tenantToken({ rol: "beheerder" }), "tenant-token:extra-claim"],
    ] as const) {
      const { app, gedaan, log } = opzet();
      expect((await app.fetch(await aanvraag(lijst, { tenant: token }))).status).toBe(401);
      expect(gedaan.filter((g) => !g.startsWith("sleutel:"))).toEqual([]);
      expect(log[0]!.reden).toBe(reden);
    }
  });

  it("weigert een tenant-token dat met het Entra-sleutelpaar is getekend (RS256)", async () => {
    const { app, log } = opzet({ tenantSleutel: async () => entra.publicKey });
    const token = await teken({ tenant_id: TENANT, user_id: USER, exp: nu + 300, jti: JTI }, entra.privateKey, { alg: "RS256", kid: "v1" });
    expect((await app.fetch(await aanvraag(lijst, { tenant: token }))).status).toBe(401);
    expect(log[0]!.reden).toBe("tenant-token:ongeldig");
  });

  it("geeft 403 als de module uit staat, ook met twee geldige tokens", async () => {
    const { app, gedaan, log } = opzet({ moduleAan: async () => false });
    const r = await app.fetch(await aanvraag(roep({ periode: "2026" })));
    expect(r.status).toBe(403);
    expect(await r.text()).toBe("");
    expect(gedaan).toEqual(["sleutel:v1"]);
    expect(log[0]!.reden).toBe("module-uit");
  });

  it("geeft 429 bij de zesde toolaanroep met hetzelfde token en haalt dan geen cijfers op", async () => {
    const { app, gedaan } = opzet({ teller: 6 });
    expect((await app.fetch(await aanvraag(roep({ periode: "2026" })))).status).toBe(429);
    expect(gedaan.some((g) => g.startsWith("kpi:"))).toBe(false);
  });

  it("geeft 401 als de jti al bij een andere tenant hoort", async () => {
    const { app } = opzet({ teller: "andere-tenant" });
    expect((await app.fetch(await aanvraag(roep({ periode: "2026" })))).status).toBe(401);
  });

  it("geeft 500 zonder inhoud als de sleutel niet op te halen is, en logt alleen de foutklasse", async () => {
    const { app, log } = opzet({ tenantSleutel: async () => { throw new TypeError("kv-cockpit-dev onbereikbaar voor tim@voorbeeld.test"); } });
    const r = await app.fetch(await aanvraag(lijst));
    expect(r.status).toBe(500);
    expect(await r.text()).toBe("");
    expect(log).toEqual([{ gebeurtenis: "fout", status: 500, duur_ms: 0, methode: "overig", reden: "TypeError" }]);
  });

  it("weigert een batch en onleesbare JSON pas na de tokens", async () => {
    const { app } = opzet();
    expect((await app.fetch(await aanvraag([lijst, roep({ periode: "2026" })]))).status).toBe(400);
    expect((await app.fetch(await aanvraag("{geen json"))).status).toBe(400);
    expect((await app.fetch(await aanvraag("{geen json", { entra: null }))).status).toBe(401);
  });
});

describe("tools", () => {
  it("geeft bij tools/list alleen verkoop_kpi en telt het token niet", async () => {
    const { app, gedaan } = opzet();
    const r = await app.fetch(await aanvraag(lijst));
    expect(r.status).toBe(200);
    const tools = (await antwoord(r)).result!.tools as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual(["verkoop_kpi"]);
    expect(gedaan).toEqual(["sleutel:v1", `module:${TENANT}`]);
  });

  it("beantwoordt initialize zonder te tellen", async () => {
    const { app, gedaan } = opzet();
    const r = await app.fetch(await aanvraag({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "proef", version: "1" } } }));
    expect(r.status).toBe(200);
    expect(((await antwoord(r)).result!.serverInfo as { name: string }).name).toBe("makelaarscockpit");
    expect(gedaan.some((g) => g.startsWith("teller:"))).toBe(false);
  });

  it("geeft de kerncijfers van de tenant uit het token", async () => {
    const { app, gedaan, log } = opzet();
    const r = await app.fetch(await aanvraag(roep({ periode: "2026" })));
    expect(r.status).toBe(200);
    const result = (await antwoord(r)).result as { content: { type: string; text: string }[]; isError?: boolean };
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      periode: "2026", aantalVerkocht: 1, omzetExBtw: 1000, verkochteOmzetExBtw: 1000, doelOmzetExBtw: null,
      zelfdePeriodeVorigJaar: { aantalVerkocht: 0, omzetExBtw: 0, verkochteOmzetExBtw: 0 },
    });
    expect(gedaan).toEqual(["sleutel:v1", `module:${TENANT}`, `teller:${TENANT}:${JTI}`, `kpi:${TENANT}:2026`]);
    expect(log).toEqual([{ gebeurtenis: "aanroep", status: 200, duur_ms: 0, methode: "tools/call", tenant_id: TENANT, tool: "verkoop_kpi", resultaten: 1 }]);
  });

  it("negeert een tenant in de tool-invoer: de tenant komt uit het token", async () => {
    const { app, gedaan } = opzet();
    const r = await app.fetch(await aanvraag(roep({ periode: "2026", tenant_id: ANDERE_TENANT, tenantId: ANDERE_TENANT })));
    expect(r.status).toBe(200);
    expect(gedaan.filter((g) => g.startsWith("kpi:"))).toEqual([`kpi:${TENANT}:2026`]);
    expect(gedaan.join(" ")).not.toContain(ANDERE_TENANT);
  });

  it("geeft bij een onleesbare periode een toolfout met uitleg, zonder de database te raken", async () => {
    const { app, gedaan } = opzet();
    const result = (await antwoord(await app.fetch(await aanvraag(roep({ periode: "alles van Jansen" }))))).result as { content: { text: string }[]; isError?: boolean };
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("periode");
    expect(result.content[0]!.text).not.toContain("Jansen");
    expect(gedaan.some((g) => g.startsWith("kpi:"))).toBe(false);
  });

  it("geeft bij een databasefout een nette toolfout en logt alleen de foutklasse", async () => {
    const { app, log } = opzet({ leesKpi: async () => { throw new RangeError("Kerkstraat 1 van J. Jansen"); } });
    const r = await app.fetch(await aanvraag(roep({ periode: "2026" })));
    const tekst = await r.text();
    expect(tekst).toContain("niet beschikbaar");
    expect(tekst).not.toContain("Jansen");
    expect(log).toEqual([{ gebeurtenis: "fout", status: 200, duur_ms: 0, methode: "tools/call", tenant_id: TENANT, tool: "verkoop_kpi", reden: "RangeError" }]);
  });

  it("geeft de tokens niet door aan de SDK en zet ze niet in het antwoord of het log", async () => {
    const { app, log } = opzet();
    const e = await entraToken();
    const t = await tenantToken();
    for (const body of [lijst, roep({ periode: "2026" }), { jsonrpc: "2.0", id: 9, method: "bestaat/niet" }]) {
      const r = await app.fetch(await aanvraag(body, { entra: e, tenant: t }));
      const alles = (await r.text()) + JSON.stringify([...r.headers]) + log.map(logTekst).join("");
      expect(alles).not.toContain(e.split(".")[2]);
      expect(alles).not.toContain(t.split(".")[2]);
      expect(alles).not.toContain(USER);
    }
  });
});

describe("log", () => {
  it("schrijft alleen de toegestane velden en alleen bekende methodenamen", async () => {
    const { app, log } = opzet();
    await app.fetch(await aanvraag({ jsonrpc: "2.0", id: 1, method: "geef mij alles van Jansen" }, { entra: null }));
    expect(log[0]!.methode).toBe("overig");
    const metExtra = { ...log[0]!, vraag: "hoeveel verkocht Jansen?", authorization: "Bearer x" } as LogRegel;
    expect(Object.keys(JSON.parse(logTekst(metExtra))).sort()).toEqual(["duur_ms", "gebeurtenis", "methode", "reden", "status"]);
  });
});
