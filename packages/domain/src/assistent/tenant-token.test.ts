import { describe, expect, it } from "vitest";
import { beoordeelTenantToken, maakTenantTokenClaims, TENANT_TOKEN_MAX_SECONDEN } from "./tenant-token";

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JTI = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NU = 1_800_000_000;

const kop = { alg: "ES256", kid: "v1" };
const claims = (o: Record<string, unknown> = {}) => ({ tenant_id: TENANT, user_id: USER, exp: NU + 300, jti: JTI, ...o });
const reden = (c: unknown, k: unknown = kop) => {
  const o = beoordeelTenantToken(k, c, NU);
  return o.geldig ? "geldig" : o.reden;
};

describe("maakTenantTokenClaims", () => {
  it("maakt precies vier claims met een geldigheid van vijf minuten", () => {
    expect(TENANT_TOKEN_MAX_SECONDEN).toBe(300);
    expect(maakTenantTokenClaims({ tenantId: TENANT, userId: USER, jti: JTI, nu: NU })).toEqual({ tenant_id: TENANT, user_id: USER, exp: NU + 300, jti: JTI });
  });

  it("maakt claims die de beoordeling zelf accepteert", () => {
    expect(reden(maakTenantTokenClaims({ tenantId: TENANT, userId: USER, jti: JTI, nu: NU }))).toBe("geldig");
  });

  it("weigert een tenant of gebruiker die geen uuid is", () => {
    expect(() => maakTenantTokenClaims({ tenantId: "cr", userId: USER, jti: JTI, nu: NU })).toThrow(RangeError);
    expect(() => maakTenantTokenClaims({ tenantId: TENANT, userId: "", jti: JTI, nu: NU })).toThrow(RangeError);
  });
});

describe("beoordeelTenantToken", () => {
  it("geeft tenant, gebruiker, jti en exp terug bij een geldig token", () => {
    expect(beoordeelTenantToken(kop, claims(), NU)).toEqual({ geldig: true, tenantId: TENANT, userId: USER, jti: JTI, exp: NU + 300 });
  });

  it("weigert een verlopen token, zonder speling", () => {
    expect(reden(claims({ exp: NU }))).toBe("verlopen");
    expect(reden(claims({ exp: NU - 1 }))).toBe("verlopen");
  });

  it("weigert een token dat langer dan vijf minuten geldig is, met een halve minuut speling voor klokverschil", () => {
    expect(reden(claims({ exp: NU + 330 }))).toBe("geldig");
    expect(reden(claims({ exp: NU + 331 }))).toBe("te-lang-geldig");
    expect(reden(claims({ exp: NU + 86_400 }))).toBe("te-lang-geldig");
  });

  it("weigert als een claim ontbreekt", () => {
    for (const naam of ["tenant_id", "user_id", "exp", "jti"]) expect(reden(claims({ [naam]: undefined }))).toBe("claim-ontbreekt");
  });

  it("weigert een extra claim, ook een gangbare", () => {
    expect(reden(claims({ rol: "kantoorbeheerder" }))).toBe("extra-claim");
    expect(reden(claims({ iat: NU }))).toBe("extra-claim");
    expect(reden(claims({ aud: "x" }))).toBe("extra-claim");
  });

  it("weigert een tenant_id of user_id die geen uuid is", () => {
    expect(reden(claims({ tenant_id: "cr" }))).toBe("ongeldige-claim");
    expect(reden(claims({ tenant_id: `${TENANT}' or 1=1` }))).toBe("ongeldige-claim");
    expect(reden(claims({ user_id: 42 }))).toBe("ongeldige-claim");
  });

  it("weigert een exp die geen geheel getal is en een jti met een onverwachte vorm", () => {
    expect(reden(claims({ exp: String(NU + 300) }))).toBe("ongeldige-claim");
    expect(reden(claims({ exp: NU + 0.5 }))).toBe("ongeldige-claim");
    expect(reden(claims({ jti: "kort" }))).toBe("ongeldige-claim");
    expect(reden(claims({ jti: "x".repeat(65) }))).toBe("ongeldige-claim");
    expect(reden(claims({ jti: "met spatie en nog wat tekens" }))).toBe("ongeldige-claim");
  });

  it("accepteert alleen ES256", () => {
    expect(reden(claims(), { alg: "RS256", kid: "v1" })).toBe("verkeerd-algoritme");
    expect(reden(claims(), { alg: "HS256", kid: "v1" })).toBe("verkeerd-algoritme");
    expect(reden(claims(), { alg: "none" })).toBe("verkeerd-algoritme");
    expect(reden(claims(), null)).toBe("verkeerd-algoritme");
  });

  it("weigert claims die geen object zijn", () => {
    expect(reden(null)).toBe("claim-ontbreekt");
    expect(reden([TENANT, USER])).toBe("claim-ontbreekt");
  });
});
