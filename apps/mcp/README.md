# apps/mcp

Read-only MCP-server voor de assistent (ADR-021, issue #61). Eén server voor alle tenants; alleen dev.

- `src/app.ts`: de hele keten van aanvraag naar antwoord. Volgorde: Entra-token, tenant-token, module `assistent`, gebruiksteller per token (regels in `packages/domain/src/assistent`). Daarna pas de MCP SDK, zonder de twee tokens.
- `src/tools/verkoop-kpi.ts`: de enige tool. Geeft alleen totalen terug; de tenant komt uit het tenant-token, nooit uit de invoer.
- `src/entra.ts`, `src/tenant-sleutel.ts`: publieke sleutels van Entra en van het tenant-token (Key Vault, per sleutelversie).
- `src/log.ts`: één logregel per aanvraag met vaste velden; geen vraag, antwoord, tokens of foutteksten.
- `src/index.ts`: instellingen en de HTTP-server (`/mcp`, `/health`).

Een weigering heeft geen inhoud: 401 (token), 403 (module uit), 429 (token te vaak gebruikt). De reden staat alleen als code in het log.

## Instellingen

| Variabele | Betekenis |
|---|---|
| `MCP_ENTRA_TENANT_ID` | De eigen Entra-organisatie |
| `MCP_AUDIENCES` | Toegestane `aud`, gescheiden door komma's: het appId van `cockpit-mcp-dev` (en eventueel de Application ID URI) |
| `MCP_TOEGESTANE_CLIENTS` | Client-id's die mogen aanroepen; leeg betekent alles weigeren |
| `MCP_ROL` | App-rol die in het token moet staan (standaard `Mcp.Aanroepen`) |
| `KEY_VAULT_URL`, `MCP_TENANT_SLEUTEL` | Kluis en naam van de sleutel van het tenant-token (standaard `assistent-tenant-token`) |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `AZURE_CLIENT_ID` | Database en managed identity, zoals bij de andere apps |

## Testen

`npm test -w @makelaarscockpit/mcp` draait de hele keten met lokale sleutelparen, zonder Azure en zonder database.
