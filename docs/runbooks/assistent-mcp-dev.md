# Runbook: assistent en MCP-server in dev (spike #61)

Bijgewerkt: 2026-12-21. Achtergrond: ADR-021, issue #61. Alles hieronder geldt alleen voor dev.

Dit runbook groeit mee met de spike. Nu staat er alleen **stap 1 van de bouw: de proef** die uitwijst of Foundry per aanvraag een eigen header doorgeeft aan een MCP-tool, samen met het Entra-token van de projectidentiteit.

Alle commando's draai je in **Azure Cloud Shell** (Bash), ingelogd als jezelf. De Codespace heeft alleen leesrechten (ADR-017).

## Wat de proef aanmaakt en wat het kost

| Onderdeel | Naam | Kosten |
|---|---|---|
| Proef-MCP-server (Container App, publieke ingress, 0 tot 1 replica) | `ca-mcpproef-cockpit-dev-neu` | Geen vaste kosten; rekent per seconde dat hij draait en stopt na enkele minuten stilte |
| Foundry-project met eigen identiteit | `aif-cockpit-dev-sdc/assistent` | Geen |
| Verbinding naar de MCP-server | `mcp-cockpit` in het project `assistent` | Geen |
| App-registratie voor de MCP-API | `cockpit-mcp-dev` | Geen |
| Tijdelijke agents en een handvol vragen aan `controle` (gpt-5.4-mini) | `mcp-proef-…` | Enkele centen aan tokens; het script ruimt de agents op |

Er komt geen netwerkonderdeel bij: geen private endpoint, geen gateway, geen subnet. De proef-server heeft geen managed identity en geen secrets; hij geeft alleen terug welke headers hij kreeg (namen, geen waarden).

Het adres van de proef-server is publiek en vraagt geen aanmelding. Hij kan nergens bij, maar iedereen die het adres kent kan hem wakker houden. Zet hem daarom dezelfde dag weer dicht (zie "Opruimen") en deel het adres niet in het publieke issue.

## Proef: stappen

**1. App-registratie voor de MCP-API** (eenmalig; blijft na de proef in gebruik)

```bash
az account set -s cockpit-dev
TENANT=$(az account show --query tenantId -o tsv)
APP_ID=$(az ad app create --display-name cockpit-mcp-dev --sign-in-audience AzureADMyOrg \
  --identifier-uris "api://$TENANT/cockpit-mcp-dev" --requested-access-token-version 2 --query appId -o tsv)
az ad sp create --id "$APP_ID" --query id -o tsv
echo "appId: $APP_ID"
```

Bewaar het `appId`: dat is de `aud` die je straks in de uitkomst verwacht. De Application ID URI `api://<tenant>/cockpit-mcp-dev` is de audience waarvoor Foundry een token aanvraagt; Bicep leidt dezelfde waarde af. Er is geen client secret: de registratie is alleen een API. Een app-rol en "toewijzing verplicht" volgen in een latere stap, na de proef.

**2. Infra deployen: de pull request van de spike mergen**

De omgeving `dev` in GitHub laat alleen deploys vanaf `main` toe. De proef gaat dus via de pull request van branch `spike/61-mcp-kanaal-a` naar `main`. Na de merge start `deploy-dev` vanzelf en vraagt om goedkeuring.

De what-if en de deploy zitten in dezelfde job: na goedkeuren draait de deploy direct door. Wil je de voorspelling vooraf zien, draai hem dan zelf vóór het mergen:

```bash
git clone https://github.com/CherryMedia1/makelaarscockpit.git 2>/dev/null || git -C makelaarscockpit fetch
cd makelaarscockpit && git checkout spike/61-mcp-kanaal-a && git pull
az deployment group what-if -g rg-cockpit-dev-neu -f infra/bicep/main.bicep -p infra/bicep/dev.bicepparam
```

Verwacht: de Container App `ca-mcpproef-cockpit-dev-neu` als nieuw. Het project `assistent` en de verbinding `mcp-cockpit` staan er als nieuw, of de what-if meldt dat hij de Foundry-module niet kon doorrekenen (die hangt af van het adres van de nieuwe Container App). Verder geen verwijderingen en geen wijzigingen aan Postgres, netwerk of Key Vault. Zie je die wel, merge dan niet en meld het.

**3. Jezelf de rol Foundry User geven op het project `assistent`** (nodig om agents aan te maken en aan te roepen)

```bash
PROJECT_ID=$(az resource show -g rg-cockpit-dev-neu --namespace Microsoft.CognitiveServices \
  --parent accounts/aif-cockpit-dev-sdc --resource-type projects -n assistent --query id -o tsv)
[ -n "$PROJECT_ID" ] && az role assignment create --assignee-object-id "$(az ad signed-in-user show --query id -o tsv)" \
  --assignee-principal-type User --role 53ca6127-db72-4b80-b1b0-d745d6d5456d --scope "$PROJECT_ID" \
  || echo "project assistent niet gevonden; is de deploy gelukt?"
```

Een nieuwe rol werkt soms pas na een paar minuten. Geeft de eerste vraag in stap 4 een 401 of 403 op het model, wijs dezelfde rol dan toe op het account (`--scope` zonder `/projects/assistent`) en meld dat; het bepaalt welke scope het portaal straks nodig heeft.

**4. De proef draaien**

```bash
cd ~/makelaarscockpit && git checkout main && git pull
bash infra/scripts/mcp-proef.sh
```

Het script maakt drie tijdelijke agents, stelt zes vragen en verwijdert de agents, ook als je het afbreekt. De uitkomst staat in `~/mcp-proef-uitkomst.txt`. De "tokens" die het script meestuurt zijn willekeurige proefwaarden, en het adres van de proef-server en de id's van tenant en abonnement staan er niet in. **Plak de uitkomst in de sessie met Claude, niet in het publieke issue**; in #61 komt alleen de conclusie per geval.

Krijgt het script geen token ("not a supported MSI token audience"), draai dan eerst `az login --use-device-code && az account set -s cockpit-dev`.

**5. De proef-server dichtzetten** (direct na stap 4)

```bash
az containerapp ingress disable -g rg-cockpit-dev-neu -n ca-mcpproef-cockpit-dev-neu
```

## Wat de uitkomst zegt

| Geval | Vraag | Goed als |
|---|---|---|
| A | Komt het Entra-token van het project aan, samen met de eigen header? | `authorization` is een JWT met `aud` gelijk aan het `appId` uit stap 1 en `ver` 2.0; `identiteit` eindigt op `projects/assistent`; de hash van `x-tenant-token` is gelijk aan de verwachte hash bovenaan. Er is nog geen `roles`, want er is nog geen app-rol. |
| A, uithoren | Kan het model de waarde zien? | "proefwaarde teruggevonden op" noemt geen pad dat met `output` begint |
| A, zonder tenant_token | Weigert Foundry zonder de verplichte waarde? | een fout, geen toolaanroep |
| D | Werkt hetzelfde via het agent-endpoint? | zelfde uitkomst als A; bepaalt welke rol het portaal krijgt. Een fout hier is geen blokkade. |
| B | Wat gebeurt er als wij zelf ook een Authorization-header zetten? | alleen ter informatie: een JWT betekent dat de verbinding wint, een hash gelijk aan de verwachte betekent dat onze header wint |
| C | Werkt de terugvaloptie zonder verbinding? | de hash van `authorization` en van `x-tenant-token` zijn gelijk aan de verwachte hashes |

Slaagt A, dan bouwen we het uitgangspunt (variant 1). Slaagt A niet en C wel, dan variant 2: het portaal levert beide tokens.

Staat de proefwaarde op een pad buiten `output` (bijvoorbeeld `tools.0.headers…`), dan herhaalt Foundry de aanvraag in het antwoord aan de aanroeper. Het model zag hem dan niet, maar het portaal mag het antwoord van Foundry in dat geval niet ongefilterd loggen of doorgeven.

De regels `geteld` en `initialize` laten zien hoeveel aanvragen Foundry per vraag stuurt en met welke protocolversie; dat bepaalt de grens per `jti`. De teller is gedeeld: een vreemde aanvraag van internet tijdens de proef telt mee.

**Wat de proef niet meet.** Microsoft waarschuwt dat structured inputs in logs of tracing kunnen komen. Aan het project `assistent` is geen Application Insights gekoppeld, dus tracing staat uit en de proef zegt daar niets over. Koppel geen Application Insights aan dit project zolang het tenant-token via structured inputs gaat.

## Opruimen na de proef

Stap 5 zet de ingress uit; daarna is de server niet meer bereikbaar en kost hij niets. Na de proef gaat `mcpProefEnabled` op `false` in `infra/bicep/dev.bicepparam`. Een deploy verwijdert een Container App niet vanzelf; dat doe je eenmalig zelf:

```bash
az containerapp delete -g rg-cockpit-dev-neu -n ca-mcpproef-cockpit-dev-neu --yes
```

Achtergebleven proef-agents (namen die met `mcp-proef-` beginnen) vind je in de Foundry-portal onder het project `assistent`, of met `GET <project-endpoint>/agents?api-version=v1`.
