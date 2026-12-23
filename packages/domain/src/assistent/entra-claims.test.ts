import { describe, expect, it } from "vitest";
import { beoordeelEntraClaims, type EntraVerwachting } from "./entra-claims";

const TID = "11111111-1111-4111-8111-111111111111";
const API = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const NU = 1_800_000_000;

const verwacht: EntraVerwachting = { tenantId: TID, audiences: [API], toegestaneClients: [CLIENT], rol: "Mcp.Aanroepen" };
const v2 = (o: Record<string, unknown> = {}) => ({
  iss: `https://login.microsoftonline.com/${TID}/v2.0`, aud: API, tid: TID, azp: CLIENT, ver: "2.0",
  exp: NU + 600, nbf: NU - 60, roles: ["Mcp.Aanroepen"], ...o,
});
const reden = (claims: unknown, v: EntraVerwachting = verwacht) => {
  const o = beoordeelEntraClaims(claims, v, NU);
  return o.geldig ? "geldig" : o.reden;
};

describe("beoordeelEntraClaims", () => {
  it("accepteert een v2-token van een client op de allowlist met de rol", () => {
    expect(beoordeelEntraClaims(v2(), verwacht, NU)).toEqual({ geldig: true, client: CLIENT });
  });

  it("accepteert een v1-token: uitgever sts.windows.net en de aanroeper in appid", () => {
    const v1 = v2({ iss: `https://sts.windows.net/${TID}/`, ver: "1.0", azp: undefined, appid: CLIENT });
    expect(beoordeelEntraClaims(v1, verwacht, NU)).toEqual({ geldig: true, client: CLIENT });
  });

  it("weigert een verlopen token, ook precies op exp", () => {
    expect(reden(v2({ exp: NU }))).toBe("verlopen");
    expect(reden(v2({ exp: NU - 1 }))).toBe("verlopen");
  });

  it("weigert een token dat nog niet geldig is, met een minuut speling voor klokverschil", () => {
    expect(reden(v2({ nbf: NU + 61 }))).toBe("nog-niet-geldig");
    expect(reden(v2({ nbf: NU + 60 }))).toBe("geldig");
  });

  it("weigert een andere uitgever of een andere organisatie", () => {
    const ander = "99999999-9999-4999-8999-999999999999";
    expect(reden(v2({ iss: `https://login.microsoftonline.com/${ander}/v2.0` }))).toBe("verkeerde-uitgever");
    expect(reden(v2({ iss: `https://login.microsoftonline.com/${ander}/v2.0`, tid: ander }))).toBe("verkeerde-uitgever");
    expect(reden(v2({ tid: ander }))).toBe("verkeerde-uitgever");
    expect(reden(v2({ iss: `https://evil.example/${TID}/v2.0` }))).toBe("verkeerde-uitgever");
  });

  it("weigert een andere audience, ook als die in een lijst staat", () => {
    expect(reden(v2({ aud: "api://iets-anders" }))).toBe("verkeerde-audience");
    expect(reden(v2({ aud: [API, "api://iets-anders"] }))).toBe("verkeerde-audience");
  });

  it("weigert een client die niet op de allowlist staat", () => {
    expect(reden(v2({ azp: "44444444-4444-4444-8444-444444444444" }))).toBe("client-niet-toegestaan");
    expect(reden(v2({ iss: `https://sts.windows.net/${TID}/`, azp: undefined, appid: "44444444-4444-4444-8444-444444444444" }))).toBe("client-niet-toegestaan");
  });

  it("kijkt bij een v2-token niet naar appid en bij een v1-token niet naar azp", () => {
    expect(reden(v2({ azp: undefined, appid: CLIENT }))).toBe("client-niet-toegestaan");
    expect(reden(v2({ iss: `https://sts.windows.net/${TID}/`, appid: undefined, azp: CLIENT }))).toBe("client-niet-toegestaan");
  });

  it("weigert alles bij een lege allowlist", () => {
    expect(reden(v2(), { ...verwacht, toegestaneClients: [] })).toBe("client-niet-toegestaan");
    expect(reden(v2({ azp: "" }), { ...verwacht, toegestaneClients: [""] })).toBe("client-niet-toegestaan");
  });

  it("vergelijkt client-id's zonder op hoofdletters te letten", () => {
    expect(reden(v2({ azp: CLIENT.toUpperCase() }))).toBe("geldig");
  });

  it("weigert als de rol ontbreekt", () => {
    expect(reden(v2({ roles: [] }))).toBe("rol-ontbreekt");
    expect(reden(v2({ roles: undefined }))).toBe("rol-ontbreekt");
    expect(reden(v2({ roles: "Mcp.Aanroepen" }))).toBe("rol-ontbreekt");
    expect(reden(v2({ roles: ["Iets.Anders"] }))).toBe("rol-ontbreekt");
  });

  it("weigert claims die geen object zijn of waar exp ontbreekt", () => {
    expect(reden(null)).toBe("ongeldig");
    expect(reden("token")).toBe("ongeldig");
    expect(reden(v2({ exp: undefined }))).toBe("ongeldig");
    expect(reden(v2({ exp: "1800000600" }))).toBe("ongeldig");
  });
});
