// Start van de MCP-server: leest de instellingen, koppelt Entra, Key Vault en de database aan de app en luistert op HTTP.
import { createServer } from "node:http";
import { leesKpiRegels, leesOmzetdoelen, maakDb, metTenant, moduleAan, ruimTokenGebruikOp, telTokenGebruik } from "@makelaarscockpit/db";
import { MAX_BODY_BYTES, maakApp } from "./app";
import { entraSleutels } from "./entra";
import { schrijfLog } from "./log";
import { keyVaultLezer, tenantSleutels } from "./tenant-sleutel";

function vereist(naam: string): string {
  const waarde = process.env[naam];
  if (!waarde) throw new Error(`omgevingsvariabele ${naam} ontbreekt`);
  return waarde;
}
const lijst = (waarde: string | undefined) => (waarde ?? "").split(",").map((w) => w.trim()).filter(Boolean);

const tenantId = vereist("MCP_ENTRA_TENANT_ID");
const db = maakDb();

const app = maakApp({
  verwacht: {
    tenantId,
    audiences: lijst(vereist("MCP_AUDIENCES")),
    // Leeg betekent: alles weigeren. De server start dan wel, zodat /health werkt en de fout in het log zichtbaar is.
    toegestaneClients: lijst(process.env.MCP_TOEGESTANE_CLIENTS),
    rol: process.env.MCP_ROL ?? "Mcp.Aanroepen",
  },
  entraSleutel: entraSleutels(tenantId),
  tenantSleutel: tenantSleutels(await keyVaultLezer(vereist("KEY_VAULT_URL"), process.env.MCP_TENANT_SLEUTEL ?? "assistent-tenant-token")),
  moduleAan: (t) => metTenant(db, t, (tx) => moduleAan(tx, t, "assistent")),
  telGebruik: (t, jti, exp) =>
    metTenant(db, t, async (tx) => {
      await ruimTokenGebruikOp(tx, t);
      return telTokenGebruik(tx, t, jti, exp);
    }),
  leesKpi: (t, jaar) => metTenant(db, t, async (tx) => ({ regels: await leesKpiRegels(tx, t, jaar), doelen: await leesOmzetdoelen(tx, t, jaar) })),
  nu: () => new Date(),
  log: schrijfLog,
});

const server = createServer(async (req, res) => {
  try {
    const delen: Buffer[] = [];
    let grootte = 0;
    for await (const deel of req) {
      grootte += (deel as Buffer).length;
      if (grootte > MAX_BODY_BYTES) {
        res.writeHead(413).end();
        return;
      }
      delen.push(deel as Buffer);
    }
    const headers = new Headers();
    for (const [naam, waarde] of Object.entries(req.headers)) if (waarde !== undefined) headers.set(naam, Array.isArray(waarde) ? waarde.join(", ") : waarde);
    const metBody = req.method !== "GET" && req.method !== "HEAD";
    const antwoord = await app.fetch(new Request(`http://mcp${req.url ?? "/"}`, { method: req.method ?? "GET", headers, ...(metBody ? { body: Buffer.concat(delen) } : {}) }));
    res.writeHead(antwoord.status, Object.fromEntries(antwoord.headers));
    res.end(Buffer.from(await antwoord.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const poort = Number(process.env.PORT ?? 8080);
server.listen(poort, () => console.log(JSON.stringify({ gebeurtenis: "gestart", poort, toegestane_clients: lijst(process.env.MCP_TOEGESTANE_CLIENTS).length })));
for (const signaal of ["SIGTERM", "SIGINT"] as const) process.on(signaal, () => server.close(() => void db.end().finally(() => process.exit(0))));
