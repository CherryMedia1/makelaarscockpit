// Het tenant-token: een kortlevend bewijs voor welke tenant en gebruiker een vraag aan de assistent is (ADR-021, punt 2).
// Het portaal maakt het uit de sessie en laat het signeren in Key Vault; de MCP-server controleert de handtekening en
// vraagt hier het oordeel over kop en claims. De tenant komt nergens anders vandaan dan uit dit token.

export const TENANT_TOKEN_ALGORITME = "ES256";
export const TENANT_TOKEN_MAX_SECONDEN = 300;
/** Speling voor klokverschil tussen portaal en MCP-server bij de controle op de maximale geldigheid. */
export const TENANT_TOKEN_SPELING_SECONDEN = 30;

export type TenantTokenClaims = { tenant_id: string; user_id: string; exp: number; jti: string };

/** "ongeldig" komt van de aanroeper: het token ontbreekt, is onleesbaar of de handtekening klopt niet. */
export type TenantTokenReden = "ongeldig" | "verkeerd-algoritme" | "claim-ontbreekt" | "extra-claim" | "ongeldige-claim" | "verlopen" | "te-lang-geldig";
export type TenantTokenOordeel =
  | { geldig: true; tenantId: string; userId: string; jti: string; exp: number }
  | { geldig: false; reden: TenantTokenReden };

const CLAIMS = ["tenant_id", "user_id", "exp", "jti"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JTI = /^[A-Za-z0-9_-]{16,64}$/;
const isObject = (w: unknown): w is Record<string, unknown> => typeof w === "object" && w !== null && !Array.isArray(w);

/** `nu` in seconden sinds 1970. */
export function maakTenantTokenClaims(invoer: { tenantId: string; userId: string; jti: string; nu: number }): TenantTokenClaims {
  if (!UUID.test(invoer.tenantId)) throw new RangeError("tenantId moet een uuid zijn");
  if (!UUID.test(invoer.userId)) throw new RangeError("userId moet een uuid zijn");
  if (!JTI.test(invoer.jti)) throw new RangeError("jti heeft een onverwachte vorm");
  if (!Number.isInteger(invoer.nu)) throw new RangeError("nu moet een geheel aantal seconden zijn");
  return { tenant_id: invoer.tenantId.toLowerCase(), user_id: invoer.userId.toLowerCase(), exp: invoer.nu + TENANT_TOKEN_MAX_SECONDEN, jti: invoer.jti };
}

/** Oordeel over de kop en de claims van een tenant-token waarvan de handtekening al klopt. `nu` in seconden sinds 1970. */
export function beoordeelTenantToken(kop: unknown, claims: unknown, nu: number): TenantTokenOordeel {
  const weiger = (reden: TenantTokenReden): TenantTokenOordeel => ({ geldig: false, reden });
  if (!isObject(kop) || kop.alg !== TENANT_TOKEN_ALGORITME) return weiger("verkeerd-algoritme");
  if (!isObject(claims) || CLAIMS.some((naam) => claims[naam] === undefined)) return weiger("claim-ontbreekt");
  if (Object.keys(claims).some((naam) => !(CLAIMS as readonly string[]).includes(naam))) return weiger("extra-claim");

  const { tenant_id: tenantId, user_id: userId, exp, jti } = claims;
  if (typeof tenantId !== "string" || !UUID.test(tenantId) || typeof userId !== "string" || !UUID.test(userId)) return weiger("ongeldige-claim");
  if (typeof exp !== "number" || !Number.isInteger(exp) || typeof jti !== "string" || !JTI.test(jti)) return weiger("ongeldige-claim");
  if (exp <= nu) return weiger("verlopen");
  if (exp > nu + TENANT_TOKEN_MAX_SECONDEN + TENANT_TOKEN_SPELING_SECONDEN) return weiger("te-lang-geldig");

  return { geldig: true, tenantId: tenantId.toLowerCase(), userId: userId.toLowerCase(), jti, exp };
}
