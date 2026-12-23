import { describe, expect, it } from "vitest";
import { beoordeelToegang, MAX_AANROEPEN_PER_TOKEN, teltAlsGebruik, type ToegangStappen } from "./toegang";
import type { EntraOordeel } from "./entra-claims";
import type { TenantTokenOordeel } from "./tenant-token";

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JTI = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CLIENT = "33333333-3333-4333-8333-333333333333";

const entraGoed: EntraOordeel = { geldig: true, client: CLIENT };
const tokenGoed: TenantTokenOordeel = { geldig: true, tenantId: TENANT, userId: USER, jti: JTI, exp: 1_800_000_300 };

function opzet(o: { entra?: EntraOordeel; token?: TenantTokenOordeel; module?: boolean; teller?: number | "andere-tenant" } = {}) {
  const gedaan: string[] = [];
  const stappen: ToegangStappen = {
    entra: async () => { gedaan.push("entra"); return o.entra ?? entraGoed; },
    tenantToken: async () => { gedaan.push("tenant-token"); return o.token ?? tokenGoed; },
    moduleAan: async (tenantId) => { gedaan.push(`module:${tenantId}`); return o.module ?? true; },
    telGebruik: async (tenantId, jti, exp) => { gedaan.push(`teller:${tenantId}:${jti}:${exp}`); return o.teller ?? 1; },
  };
  return { gedaan, stappen };
}

describe("teltAlsGebruik", () => {
  it("telt alleen tools/call", () => {
    expect(teltAlsGebruik("tools/call")).toBe(true);
    for (const m of ["initialize", "tools/list", "notifications/initialized", "ping", "", "TOOLS/CALL"]) expect(teltAlsGebruik(m)).toBe(false);
  });
});

describe("beoordeelToegang", () => {
  it("laat een aanroep toe na Entra, tenant-token, module en teller, in die volgorde", async () => {
    const { gedaan, stappen } = opzet();
    expect(await beoordeelToegang(stappen, { telt: true })).toEqual({ toegestaan: true, tenantId: TENANT, userId: USER, client: CLIENT, gebruik: 1 });
    expect(gedaan).toEqual(["entra", "tenant-token", `module:${TENANT}`, `teller:${TENANT}:${JTI}:1800000300`]);
  });

  it("bekijkt zonder geldig Entra-token het tenant-token niet en raakt de database niet", async () => {
    const { gedaan, stappen } = opzet({ entra: { geldig: false, reden: "client-niet-toegestaan" } });
    expect(await beoordeelToegang(stappen, { telt: true })).toEqual({ toegestaan: false, status: 401, reden: "entra:client-niet-toegestaan" });
    expect(gedaan).toEqual(["entra"]);
  });

  it("raakt zonder geldig tenant-token de database niet", async () => {
    const { gedaan, stappen } = opzet({ token: { geldig: false, reden: "verlopen" } });
    expect(await beoordeelToegang(stappen, { telt: true })).toEqual({ toegestaan: false, status: 401, reden: "tenant-token:verlopen" });
    expect(gedaan).toEqual(["entra", "tenant-token"]);
  });

  it("weigert met twee geldige tokens als de module uit staat, en telt dan niet", async () => {
    const { gedaan, stappen } = opzet({ module: false });
    expect(await beoordeelToegang(stappen, { telt: true })).toEqual({ toegestaan: false, status: 403, reden: "module-uit" });
    expect(gedaan).toEqual(["entra", "tenant-token", `module:${TENANT}`]);
  });

  it("laat de vijfde aanroep toe en weigert de zesde", async () => {
    expect(MAX_AANROEPEN_PER_TOKEN).toBe(5);
    expect((await beoordeelToegang(opzet({ teller: 5 }).stappen, { telt: true })).toegestaan).toBe(true);
    expect(await beoordeelToegang(opzet({ teller: 6 }).stappen, { telt: true })).toEqual({ toegestaan: false, status: 429, reden: "te-vaak-gebruikt" });
  });

  it("weigert een jti die al bij een andere tenant hoort", async () => {
    expect(await beoordeelToegang(opzet({ teller: "andere-tenant" }).stappen, { telt: true })).toEqual({ toegestaan: false, status: 401, reden: "jti-van-andere-tenant" });
  });

  it("telt initialize en tools/list niet, maar controleert wel tokens en module", async () => {
    const { gedaan, stappen } = opzet();
    expect(await beoordeelToegang(stappen, { telt: false })).toEqual({ toegestaan: true, tenantId: TENANT, userId: USER, client: CLIENT, gebruik: null });
    expect(gedaan).toEqual(["entra", "tenant-token", `module:${TENANT}`]);
  });

  it("weigert als de teller een onbruikbare waarde geeft", async () => {
    for (const teller of [0, -1, Number.NaN, 1.5]) {
      expect(await beoordeelToegang(opzet({ teller }).stappen, { telt: true })).toEqual({ toegestaan: false, status: 429, reden: "te-vaak-gebruikt" });
    }
  });
});
