# ADR-021 MCP-server als multi-tenant afnemer van het platform
Datum: 2026-12-21 · Status: voorgesteld (concept bij spike #61; nog niets gebouwd)
## Context
Het portaal krijgt een assistent die vragen over de eigen cijfers beantwoordt. Het taalmodel draait in Microsoft Foundry (ADR-014) en haalt gegevens op via een tool. Die tool wordt een MCP-server: dezelfde server kan later ook door andere afnemers worden gebruikt, zoals Copilot bij een kantoor.

Dat maakt de MCP-server de tweede afnemer van de gegevens naast het portaal. ADR-008 voorzag voor dat moment een Fastify-API (`apps/api`). Drie feiten bepalen het ontwerp:
- **De aanroeper is geen ingelogde gebruiker.** Foundry roept de MCP-server aan namens een gebruiker van het portaal. De sessie-cookie (ADR-009) reist niet mee; de tenant moet op een andere, controleerbare manier meekomen.
- **Een taalmodel bepaalt de tool-parameters.** Alles wat het model kan invullen, kan door een gebruiker of door tekst in de gegevens worden gestuurd. De tenant mag daarom nooit een parameter zijn (harde regel 1).
- **Foundry op dev is een basisopzet**: publiek bereikbaar met Entra-toegang (ADR-014, punt 5), zonder Standard Agent Setup en zonder eigen VNet. Een privé MCP-endpoint wordt daar niet ondersteund.

Er zijn twee kanalen te onderscheiden:
- **Kanaal A:** portaal → Foundry-agent → MCP-server. Wij beheren beide uiteinden.
- **Kanaal B:** Copilot (of een andere agent) in de Microsoft-omgeving van een kantoor → MCP-server. De aanroeper komt uit een andere Entra-organisatie.
## Beslissing
1. **Eén MCP-server voor alle tenants** in een nieuwe workspace `apps/mcp`: TypeScript MCP SDK, Streamable HTTP, stateless, als Container App. Alleen lezen. `apps/api` blijft leeg; de MCP-server leest net als het portaal via `packages/db` en rekent met `packages/domain` (ADR-008, punt 3 blijft gelden).
2. **Kanaal A gebruikt twee tokens per aanvraag.**
   - Een **Entra-token** bewijst wie aanroept. De server controleert handtekening, `iss`, `aud` (de eigen app-registratie), `exp` en de aanroeper (`azp`, of `appid` bij v1-tokens) tegen een allowlist.
   - Een **tenant-token** bewijst voor welke tenant en gebruiker. Het portaal maakt het per vraag aan uit de sessie: een JWT van hoogstens 5 minuten met alleen `tenant_id`, `user_id`, `exp` en `jti`, ondertekend met een sleutel in Key Vault. De private sleutel verlaat Key Vault niet.
3. **De tenant komt alleen uit het tenant-token.** Tool-parameters met een tenant worden genegeerd; er is geen terugvaloptie. Daarna gelden de bestaande lagen: `metTenant`, een filter op `tenant_id` in elke query en row-level security als vangnet.
4. **Signeren en verifiëren zijn gescheiden identiteiten.** Het portaal mag signeren; de MCP-server heeft een eigen managed identity die alleen de publieke sleutel mag lezen. De MCP-server kan dus zelf geen tenant-tokens maken.
5. **De module `assistent` staat per tenant aan of uit** in `tenant_module`. Staat hij uit, dan weigert de server, ook met geldige tokens.
6. **Tools geven alleen aggregaten terug.** De eerste tool is `verkoop_kpi(periode)`: aantallen, bedragen en de periode. Geen relaties, adressen of namen van medewerkers. De gegevens komen uit de spiegel in Postgres, niet uit Realworks (ADR-005 wordt niet geraakt: er wordt niets geschreven en `packages/realworks` wordt niet gebruikt).
7. **Hergebruik van een tenant-token is begrensd, niet eenmalig.** Foundry stuurt binnen één vraag meerdere MCP-aanvragen met hetzelfde token (`initialize`, `tools/list`, een of meer keren `tools/call`). De server telt het gebruik per `jti` in Postgres en weigert boven een klein maximum of na `exp`.
8. **Logging en metering:** alleen toolnaam, `tenant_id`, duur, aantal resultaten en tokenaantallen. Nooit de vraag, het antwoord, namen of adressen (harde regel 2).
9. **Netwerk in dev:** _nog te kiezen door Tim (zie het plan bij #61)._ Voorstel: tijdelijk publieke ingress, met de twee tokens als slot, en private networking samen met de andere diensten vóór prod (ADR-014, punt 5).
10. **Kanaal B is een vervolg en zit niet in deze spike.** De opzet: een multi-tenant app-registratie, het kantoor geeft toestemming in de eigen Entra-organisatie, en de server leidt de tenant af uit `tid` in het Entra-token van de gebruiker. De koppeling `tid` → `tenant_id` bestaat al als `tenant.microsoft_tenant_id` (ADR-009); een aparte tabel `tenant_entra` is pas nodig als een kantoor meerdere organisaties heeft. Kanaal B krijgt een eigen ADR.
## Gevolgen
- Er komt een tweede Container App en een tweede managed identity in dev. De rolopdrachten daarvoor vragen eerst een aanpassing van de conditie uit ADR-018.
- Het portaal krijgt een recht dat het nog niet had: signeren met een Key Vault-sleutel. Wie het portaal overneemt, kan tenant-tokens maken voor elke tenant; dat is niet meer dan het portaal nu al kan via de database.
- Het tenant-token reist via Foundry. Foundry bewaart headers volgens de documentatie niet, maar het token is daar wel zichtbaar. De korte geldigheid en de begrenzing per `jti` beperken wat een gelekt token waard is.
- Foundry kan een header per aanvraag combineren met een Entra-token van de projectidentiteit (documentatie gelezen op 2026-12-21): de agentdefinitie bevat een placeholder als headerwaarde en het portaal levert de waarde per aanvraag als *structured input*. De MCP-tool verwijst daarnaast naar een projectverbinding met `ProjectManagedIdentity`. Dit is nog niet in dev aangetoond; de spike begint met een proef (`docs/runbooks/assistent-mcp-dev.md`). De uitkomst bepaalt welke identiteit op de allowlist staat (het Foundry-project of het portaal). Dit ADR wordt daarop bijgewerkt voordat het de status geaccepteerd krijgt.
- Dezelfde documentatie waarschuwt dat structured inputs in logs en tracing van Foundry kunnen belanden, en raadt af er tokens in te zetten. Het tenant-token gaat er toch doorheen. Daarom is het kort geldig en begrensd per `jti`, krijgt het project `assistent` geen Application Insights-koppeling, en vraagt het portaal antwoorden op zonder opslag (`store: false`).
- Publieke ingress is niet tot Foundry te beperken: er is geen service tag of vast uitgaand adres zonder eigen VNet. De twee tokens zijn het enige slot. Een privé-route vraagt een nieuw Foundry-account, omdat netwerkinjectie niet achteraf kan en het account in dezelfde regio als het VNet moet staan.
- Vragen en antwoorden van de assistent gaan door Foundry. Daar gelden de afspraken uit ADR-014: alleen Data Zone Standard (EU), en geen echte klantgegevens voordat de aangepaste misbruikdetectie is toegekend. In de spike staat de module alleen aan voor een verzonnen tenant.
- Elke nieuwe tool vraagt een eigen afweging: geeft hij persoonsgegevens terug, dan volstaat dit ADR niet.
- Met `minReplicas: 0` duurt de eerste aanvraag na stilte enkele seconden langer.
- Harde regels: dit raakt regel 1 (tenant uit het token, niet uit invoer), regel 2 (logging) en regel 3 (sleutel in Key Vault, toegang met managed identity). Regel 4 en 5 worden niet geraakt. Alles blijft binnen regel 6 (alleen dev).
