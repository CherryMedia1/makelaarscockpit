// De publieke sleutel van het tenant-token, per sleutelversie uit Key Vault (ADR-021, punt 4). De MCP-server mag de
// sleutel alleen lezen, niet signeren. De versie staat als `kid` in het token. Een uitgeschakelde versie telt als
// onbekend; omdat het antwoord kort wordt bewaard, werkt uitschakelen binnen een minuut door.
import { importJWK, type CryptoKey } from "jose";

export type SleutelVersie = { ingeschakeld: boolean; crv: string | undefined; x: Uint8Array | undefined; y: Uint8Array | undefined };
export type LeesSleutelVersie = (versie: string) => Promise<SleutelVersie | null>;

export const BEWAARTIJD_MS = 60_000;
const VERSIE = /^[0-9a-f]{32}$/;

export function tenantSleutels(lees: LeesSleutelVersie, nu: () => number = Date.now): (kid: string) => Promise<CryptoKey | null> {
  const bewaard = new Map<string, { sleutel: CryptoKey | null; tot: number }>();
  return async (kid) => {
    // De kid komt uit een token waarvan de handtekening nog niet is gecontroleerd: alleen de vorm van een Key Vault-versie.
    if (!VERSIE.test(kid)) return null;
    const bekend = bewaard.get(kid);
    if (bekend && bekend.tot > nu()) return bekend.sleutel;

    const versie = await lees(kid);
    const bruikbaar = versie && versie.ingeschakeld && versie.crv === "P-256" && versie.x && versie.y;
    const sleutel = bruikbaar
      ? ((await importJWK({ kty: "EC", crv: "P-256", x: Buffer.from(versie.x!).toString("base64url"), y: Buffer.from(versie.y!).toString("base64url") }, "ES256")) as CryptoKey)
      : null;
    if (bewaard.size > 50) bewaard.clear();
    bewaard.set(kid, { sleutel, tot: nu() + BEWAARTIJD_MS });
    return sleutel;
  };
}

/** Leest een sleutelversie uit Key Vault met de managed identity van de MCP-server. */
export async function keyVaultLezer(vaultUrl: string, sleutelNaam: string): Promise<LeesSleutelVersie> {
  const { KeyClient } = await import("@azure/keyvault-keys");
  const { DefaultAzureCredential } = await import("@azure/identity");
  const clientId = process.env.AZURE_CLIENT_ID;
  const client = new KeyClient(vaultUrl, new DefaultAzureCredential(clientId ? { managedIdentityClientId: clientId } : {}));
  return async (versie) => {
    try {
      const sleutel = await client.getKey(sleutelNaam, { version: versie });
      return { ingeschakeld: sleutel.properties.enabled === true, crv: sleutel.key?.crv, x: sleutel.key?.x, y: sleutel.key?.y };
    } catch (fout) {
      if ((fout as { statusCode?: number }).statusCode === 404) return null;
      throw fout;
    }
  };
}
