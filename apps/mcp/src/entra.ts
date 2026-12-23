// Publieke sleutels van de eigen Entra-organisatie, waarmee de handtekening van het Entra-token wordt gecontroleerd.
// jose haalt de sleutelset op, bewaart hem en ververst bij een onbekende `kid` (met een pauze tussen pogingen).
import { createRemoteJWKSet, type CompactVerifyGetKey } from "jose";

export function entraSleutels(tenantId: string): CompactVerifyGetKey {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error("MCP_ENTRA_TENANT_ID is geen uuid");
  return createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`), { cooldownDuration: 30_000, cacheMaxAge: 3_600_000 });
}
