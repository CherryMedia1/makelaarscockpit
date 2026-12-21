# infra/scripts

Hulpscripts voor de dev-omgeving: `dev-pauze.sh` en `dev-hervat.sh` (kosten, zie hieronder), `realworks-token-opslaan.sh` (token naar Key Vault), `realworks-test.sh` (eerste GET vanaf de laptop), `toolbox.sh` (shell vanaf het vaste IP; `toolbox-rw.sh` draait daarin), `devvm-setup.sh` (ontwikkel-VM, geparkeerd).

## Dev pauzeren en hervatten (issue #62)

Draai ze in Cloud Shell als jezelf; de Codespace heeft er de rechten niet voor (`docs/runbooks/azure-sp-claudecode.md`). Alleen `--status` werkt ook in de Codespace.

| Commando | Wat het doet |
|---|---|
| `dev-pauze.sh` | Zet het schema van de jobs uit, stopt Postgres, de toolbox en de VM. De NAT Gateway blijft staan. |
| `dev-pauze.sh --nat-uit` | Idem, en verwijdert de NAT Gateway (ongeveer € 28 per maand). |
| `dev-pauze.sh --status` | Toont de stand en wijzigt niets. |
| `dev-hervat.sh` | Start Postgres en de VM, zet het schema van de jobs terug en deployt de Bicep als de NAT Gateway ontbreekt. |
| `dev-hervat.sh --deploy` | Idem, en deployt de Bicep altijd. |

- **Alleen dev.** De scripts weigeren als de resourcegroep niet `rg-cockpit-dev-<regio>` heet of de subscription niet `cockpit-dev` is (`_dev-omgeving.sh`).
- **Herstart na 7 dagen.** Azure start een gestopte Postgres-server na 7 dagen vanzelf. `--status` toont de datum en waarschuwt als de server draait terwijl er een pauze is vastgelegd. Draai dan `dev-pauze.sh` opnieuw. Automatisch opnieuw stoppen hoort bij #38.
- **Schema van de jobs.** Een job heeft geen uit-schakelaar. Pauzeren zet de cron op 31 februari en bewaart het oude schema in de tag `pauze-schema` op de job. Een run van de workflow deploy-apps-dev zet het schema uit `apps.bicep` terug, ook tijdens een pauze.
- **NAT Gateway.** Hervatten zet hem terug volgens `natGatewayEnabled` in `infra/bicep/dev.bicepparam`. Het publieke IP `pip-nat-cockpit-dev-neu` wordt nooit aangeraakt; beide scripts controleren aan het eind dat het bestaat.
- **Uitvoer.** Alleen resourcenamen en status.
- **Na een pauze:** `docs/handleidingen/realworks-webhook-na-pauze.md`.

Getest: syntax, shellcheck, de weigering bij een verkeerde resourcegroep en `--status` tegen dev. Niet getest: pauzeren en hervatten zelf. Onzeker zijn vooral of Azure de cron `0 0 31 2 *` accepteert en of `az tag update --operation Delete` de tags weghaalt. Mislukt het eerste, dan meldt het script dat en blijft het schema aan.

## Inventarisatie van klantdata in dev (issue #39)

Twee scripts die alleen tellen. Ze tonen geen kolominhoud en geen bestandsnamen. Achtergrond: `docs/inventarisatie-klantdata-dev.md`.

### Database: `inventaris-dev.sql`

Geeft per tabel en per tenant het aantal rijen en de oudste en nieuwste aanmaakdatum. Draait in een read-only transactie en zet RLS niet uit.

- **Waar:** in de toolbox-container, gestart vanuit Cloud Shell. De firewall van Postgres laat alleen het vaste NAT-IP toe; rechtstreeks vanuit Cloud Shell lukt het niet zonder een extra firewallregel.
- **Inloggen:** met een Entra-token van de managed identity. Er is geen beheerderswachtwoord (Postgres is Entra-only).
- **Rol:** `id-cockpit-dev-neu`, de eigenaar van de tabellen. Het script loopt de tenants langs en telt per tenant binnen het RLS-beleid; `BYPASSRLS` is niet nodig.

```bash
# Cloud Shell, als jezelf
az account set -s cockpit-dev
bash infra/scripts/toolbox.sh

# in de shell van de toolbox
tdnf install -y postgresql
az login --identity --client-id "$AZURE_CLIENT_ID" --output none
export PGHOST=psql-cockpit-dev-neu.postgres.database.azure.com PGDATABASE=cockpit PGUSER=id-cockpit-dev-neu PGSSLMODE=require
export PGPASSWORD=$(az account get-access-token --resource-type oss-rdbms --query accessToken -o tsv)
curl -fsSL https://raw.githubusercontent.com/CherryMedia1/makelaarscockpit/main/infra/scripts/inventaris-dev.sql | psql -X -f -
exit
```

Zolang het script nog niet op `main` staat, vervang je `main` in de URL door de branchnaam.

Getest tegen een lokale Postgres 16 met alle migraties, niet tegen dev. Niet getest: de pakketnaam voor `psql` in het toolbox-image (`mcr.microsoft.com/azure-cli`). Werkt `tdnf install -y postgresql` niet, probeer dan `tdnf search postgresql`.

Het script stopt met `permission denied` als je inlogt met een rol die geen eigenaar is. Blok 0 van de uitvoer laat zien met welke rol je bent ingelogd en of de transactie read-only is.

### Blobs: `inventaris-dev-blobs.sh`

Geeft per container het aantal blobs, de totale grootte, de oudste en nieuwste wijzigingsdatum en het aantal soft-deleted blobs. Draait in Cloud Shell als jezelf.

Je hebt hiervoor tijdelijk de rol **Storage Blob Data Reader** op het storage-account nodig. Owner op het abonnement geeft geen toegang tot blobdata. De rol geeft leesrecht op alle blobs, dus trek hem direct na afloop weer in.

```bash
az account set -s cockpit-dev
IK=$(az ad signed-in-user show --query id -o tsv)
SCOPE=$(az storage account show -g rg-cockpit-dev-neu -n stcockpitdevneu --query id -o tsv)

# toewijzen (kan een paar minuten duren voordat het werkt)
az role assignment create --assignee-object-id "$IK" --assignee-principal-type User --role "Storage Blob Data Reader" --scope "$SCOPE" --query roleDefinitionName -o tsv

bash infra/scripts/inventaris-dev-blobs.sh

# intrekken en controleren (de laatste opdracht moet niets tonen)
az role assignment delete --assignee "$IK" --role "Storage Blob Data Reader" --scope "$SCOPE"
az role assignment list --assignee "$IK" --scope "$SCOPE" --query "[?roleDefinitionName=='Storage Blob Data Reader'].roleDefinitionName" -o tsv
```

Het script is niet tegen dev getest: de service principal van de Codespace heeft geen datarechten. Alleen de syntax en de optelling zijn gecontroleerd.
