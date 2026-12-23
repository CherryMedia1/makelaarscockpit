// Proef-MCP-server voor spike #61: meldt welke headers Foundry meestuurt. Tijdelijk; verdwijnt zodra apps/mcp er staat.
// Bewust zonder afhankelijkheden (draait als los script in een node-container, zie modules/mcp-proef.bicep).
// Geeft nooit headerwaarden of tokens terug en logt ze niet: alleen namen, lengtes, een korte hash en niet-geheime claims.
// Het adres is publiek en zonder aanmelding. Daarom neemt de server geen vrije tekst van de aanroeper over in antwoord of log:
// methoden komen uit een vaste lijst, claims en protocolwaarden worden op vorm gecontroleerd en anders vervangen door hun lengte.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const POORT = Number(process.env.PORT ?? 8080);
const PROTOCOLVERSIES = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const METHODEN = ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"];
// Claims die zeggen wie het token aanvroeg en voor wie het bedoeld is. Geen namen, e-mailadressen of de handtekening.
// Bedoeld voor het token van de projectidentiteit; bij een gebruikerstoken zijn oid en sub persoons-id's (geen namen).
const CLAIMS = ["aud", "iss", "azp", "appid", "azpacr", "appidacr", "idtyp", "oid", "sub", "tid", "roles", "scp", "ver", "iat", "exp", "xms_mirid"];
// Headers waarvan we willen weten of de waarde ongewijzigd aankomt; de aanroeper vergelijkt de hash met de eigen waarde.
const HASH_HEADERS = ["x-tenant-token", "x-proef"];
// Protocolheaders zonder geheim: hun waarde bepaalt of de MCP SDK de aanvraag straks accepteert (Accept, protocolversie).
const PROTOCOL_HEADERS = ["accept", "content-type", "mcp-protocol-version", "user-agent"];
const MAX_BODY = 16_000;
const MAX_BATCH = 10;

const TOOL = {
  name: "welke_headers",
  description: "Meldt welke HTTP-headers bij deze aanroep zijn ontvangen (alleen namen en niet-geheime tokenclaims).",
  inputSchema: { type: "object", properties: {}, additionalProperties: true },
};

/** Aantal aanvragen per JSON-RPC-methode sinds de start van deze replica; onbekende methoden tellen als "overig". */
const geteld = {};
/** Wat de laatste initialize meldde: protocolversie en naam en versie van de client (Foundry), geen gebruikersgegevens. */
let laatsteInitialize = null;

function korteHash(waarde) {
  return createHash("sha256").update(waarde).digest("hex").slice(0, 12);
}

/** Laat alleen korte tekst met onschuldige tekens door; anders alleen de lengte. */
function veilig(waarde, patroon = /^[A-Za-z0-9 ._:/,;=*+()-]{0,200}$/) {
  if (typeof waarde === "number" || typeof waarde === "boolean") return waarde;
  if (typeof waarde === "string") return patroon.test(waarde) ? waarde : { lengte: waarde.length };
  if (Array.isArray(waarde)) return waarde.slice(0, 20).map((w) => (typeof w === "string" ? veilig(w, patroon) : { soort: typeof w }));
  return { soort: waarde === null ? "null" : typeof waarde };
}

/** Leest de claims uit een bearer-token zonder de handtekening te controleren; dat is hier niet het doel. */
function tokenClaims(authorization) {
  const tekst = String(authorization ?? "");
  const delenHeader = /^(\S+) (\S+)$/.exec(tekst);
  // Onverwachte vorm (geen schema, tab, meerdere delen): niets van de waarde teruggeven.
  if (!delenHeader) return { schema: null, lengte: tekst.length, sha256_12: korteHash(tekst) };
  const schema = ["bearer", "basic"].includes(delenHeader[1].toLowerCase()) ? delenHeader[1].toLowerCase() : "anders";
  const token = delenHeader[2];
  const delen = token.split(".");
  // Geen JWT (bijvoorbeeld de proefwaarde uit het script): lengte en hash van de hele header, om met de verzonden waarde te vergelijken.
  const geenJwt = { schema, jwt: false, lengte: tekst.length, sha256_12: korteHash(tekst) };
  if (delen.length !== 3) return geenJwt;
  try {
    const kop = JSON.parse(Buffer.from(delen[0], "base64url").toString("utf8"));
    const inhoud = JSON.parse(Buffer.from(delen[1], "base64url").toString("utf8"));
    if (typeof inhoud !== "object" || inhoud === null || Array.isArray(inhoud)) return geenJwt;
    const claims = {};
    for (const naam of CLAIMS) if (inhoud[naam] !== undefined) claims[naam] = veilig(inhoud[naam], /^[A-Za-z0-9 ._:/-]{0,300}$/);
    const overig = Object.keys(inhoud).filter((n) => !CLAIMS.includes(n) && /^[A-Za-z0-9_.-]{1,40}$/.test(n));
    return { schema, jwt: true, alg: veilig(kop?.alg ?? null), claims, overigeClaims: overig.sort().slice(0, 40) };
  } catch {
    return geenJwt;
  }
}

function waarneming(req, methode) {
  const hashes = {};
  for (const naam of HASH_HEADERS) {
    const waarde = req.headers[naam];
    if (typeof waarde === "string") hashes[naam] = { lengte: waarde.length, sha256_12: korteHash(waarde) };
  }
  const protocol = {};
  for (const naam of PROTOCOL_HEADERS) if (typeof req.headers[naam] === "string") protocol[naam] = veilig(req.headers[naam]);
  return {
    methode,
    headers: Object.keys(req.headers).filter((n) => /^[a-z0-9-]{1,60}$/.test(n)).sort().slice(0, 60),
    protocol,
    authorization: req.headers.authorization ? tokenClaims(req.headers.authorization) : null,
    hashes,
  };
}

function verwerk(bericht, req) {
  const { id, method, params } = bericht ?? {};
  const methode = METHODEN.includes(method) ? method : "overig";
  geteld[methode] = (geteld[methode] ?? 0) + 1;
  if (methode === "initialize") {
    laatsteInitialize = {
      protocolVersion: veilig(String(params?.protocolVersion ?? "").slice(0, 40)),
      client: veilig(String(params?.clientInfo?.name ?? "").slice(0, 80)),
      clientVersie: veilig(String(params?.clientInfo?.version ?? "").slice(0, 40)),
    };
  }
  const gezien = waarneming(req, methode);
  console.log(JSON.stringify({ bericht: "mcp-proef", ...gezien }));
  if (id === undefined || id === null) return null; // notificatie, bv. notifications/initialized
  if (typeof id !== "string" && typeof id !== "number") return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "ongeldig id" } };
  if (methode === "initialize") {
    const gevraagd = params?.protocolVersion;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOLVERSIES.includes(gevraagd) ? gevraagd : PROTOCOLVERSIES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "mcp-proef", version: "0.1.0" },
      },
    };
  }
  if (methode === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (methode === "tools/list") return { jsonrpc: "2.0", id, result: { tools: [TOOL] } };
  if (methode === "tools/call") {
    if (params?.name !== TOOL.name) return { jsonrpc: "2.0", id, error: { code: -32602, message: "onbekende tool" } };
    // De namen van de argumenten die het model meestuurde, niet de waarden.
    const argumenten = Object.keys(params?.arguments ?? {}).filter((n) => /^[A-Za-z0-9_.-]{1,40}$/.test(n)).sort().slice(0, 20);
    const tekst = JSON.stringify({ ...gezien, laatsteInitialize, geteld: { ...geteld }, argumenten });
    return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: tekst }], isError: false } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "methode niet ondersteund" } };
}

function antwoord(res, status, inhoud) {
  const tekst = inhoud === undefined ? "" : JSON.stringify(inhoud);
  res.writeHead(status, tekst ? { "content-type": "application/json" } : {});
  res.end(tekst);
}

createServer((req, res) => {
  const pad = (req.url ?? "").split("?")[0];
  if (pad === "/health") return antwoord(res, 200, { ok: true });
  if (pad !== "/mcp") return antwoord(res, 404);
  // Stateless: geen SSE-stroom en geen sessies.
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return antwoord(res, 405);
  }
  const stukken = [];
  let grootte = 0;
  req.on("data", (stuk) => {
    grootte += stuk.length;
    if (grootte > MAX_BODY) req.destroy();
    else stukken.push(stuk);
  });
  req.on("end", () => {
    let bericht;
    try {
      bericht = JSON.parse(Buffer.concat(stukken).toString("utf8"));
    } catch {
      return antwoord(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "geen geldige JSON" } });
    }
    if (Array.isArray(bericht) && bericht.length > MAX_BATCH) {
      return antwoord(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "te veel berichten" } });
    }
    const uitkomst = Array.isArray(bericht) ? bericht.map((b) => verwerk(b, req)).filter(Boolean) : verwerk(bericht, req);
    if (uitkomst === null || (Array.isArray(uitkomst) && uitkomst.length === 0)) return antwoord(res, 202);
    return antwoord(res, 200, uitkomst);
  });
}).listen(POORT, () => console.log(JSON.stringify({ bericht: "mcp-proef gestart", poort: POORT })));
