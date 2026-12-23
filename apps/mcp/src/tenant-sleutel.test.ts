import { describe, expect, it } from "vitest";
import { CompactSign, compactVerify, exportJWK, generateKeyPair } from "jose";
import { BEWAARTIJD_MS, tenantSleutels, type SleutelVersie } from "./tenant-sleutel";

const V1 = "0123456789abcdef0123456789abcdef";
const paar = await generateKeyPair("ES256");
const jwk = await exportJWK(paar.publicKey);
const versie = (o: Partial<SleutelVersie> = {}): SleutelVersie => ({ ingeschakeld: true, crv: "P-256", x: Buffer.from(jwk.x!, "base64url"), y: Buffer.from(jwk.y!, "base64url"), ...o });

describe("tenantSleutels", () => {
  it("geeft een sleutel waarmee een token van die versie te controleren is", async () => {
    const sleutel = await tenantSleutels(async () => versie())(V1);
    const token = await new CompactSign(new TextEncoder().encode("{}")).setProtectedHeader({ alg: "ES256", kid: V1 }).sign(paar.privateKey);
    await expect(compactVerify(token, sleutel!, { algorithms: ["ES256"] })).resolves.toBeTruthy();
  });

  it("geeft null voor een onbekende of uitgeschakelde versie en voor een andere curve", async () => {
    expect(await tenantSleutels(async () => null)(V1)).toBeNull();
    expect(await tenantSleutels(async () => versie({ ingeschakeld: false }))(V1)).toBeNull();
    expect(await tenantSleutels(async () => versie({ crv: "P-384" }))(V1)).toBeNull();
  });

  it("vraagt Key Vault niets voor een kid die geen sleutelversie kan zijn", async () => {
    let gevraagd = 0;
    const sleutels = tenantSleutels(async () => { gevraagd += 1; return versie(); });
    for (const kid of ["", "v1", "../secrets/x", V1.toUpperCase(), `${V1}0`]) expect(await sleutels(kid)).toBeNull();
    expect(gevraagd).toBe(0);
  });

  it("bewaart het antwoord een minuut, zodat uitschakelen daarna doorwerkt", async () => {
    let tijd = 1_000_000;
    let ingeschakeld = true;
    let gevraagd = 0;
    const sleutels = tenantSleutels(async () => { gevraagd += 1; return versie({ ingeschakeld }); }, () => tijd);
    expect(await sleutels(V1)).not.toBeNull();
    ingeschakeld = false;
    tijd += BEWAARTIJD_MS - 1;
    expect(await sleutels(V1)).not.toBeNull();
    expect(gevraagd).toBe(1);
    tijd += 2;
    expect(await sleutels(V1)).toBeNull();
    expect(gevraagd).toBe(2);
  });
});
