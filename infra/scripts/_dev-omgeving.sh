# Gedeeld door dev-pauze.sh en dev-hervat.sh; niet zelf uitvoeren.
# Zet de resourcenamen en weigert alles wat geen dev is (harde regel 6).
# shellcheck shell=bash disable=SC2034

RG="${COCKPIT_RG:-rg-cockpit-dev-neu}"

# De naam moet rg-cockpit-dev-<regio> zijn. Zo kan een verkeerde COCKPIT_RG nooit test of prod raken.
if [[ ! "$RG" =~ ^rg-cockpit-dev-[a-z0-9]+$ ]]; then
  echo "Geweigerd: '$RG' is geen dev-resourcegroep (verwacht rg-cockpit-dev-<regio>)." >&2
  exit 1
fi

sub=$(az account show --query name -o tsv | tr -d '\r')
if [[ "$sub" != "cockpit-dev" ]]; then
  echo "Geweigerd: actieve subscription is '$sub', verwacht 'cockpit-dev'." >&2
  exit 1
fi

if [[ "$(az group exists -n "$RG" | tr -d '\r')" != "true" ]]; then
  echo "Geweigerd: resourcegroep '$RG' bestaat niet in deze subscription." >&2
  exit 1
fi

SUFFIX="${RG#rg-}" # cockpit-dev-neu
PG="psql-$SUFFIX"
VNET="vnet-$SUFFIX"
NAT="nat-$SUFFIX"
PIP="pip-nat-$SUFFIX"
WEB="ca-web-$SUFFIX"
TOOLBOX="ca-toolbox-$SUFFIX"
VM="vm-$SUFFIX"

# Cron die nooit afgaat (31 februari). Container Apps-jobs hebben geen uit-schakelaar.
CRON_NOOIT="0 0 31 2 *"
# Tags waarin de pauze wordt vastgelegd.
TAG_SINDS="pauze-sinds"   # op de Postgres-server: datum van stoppen
TAG_SCHEMA="pauze-schema" # op een job: het schema van vóór de pauze

# Eén veld van een resource als tekst; leeg als de resource of het veld niet bestaat.
veld() { # veld <query> <az-subcommando...>
  local query="$1"
  shift
  az "$@" --query "$query" -o tsv 2>/dev/null | tr -d '\r' || true
}

# Eén veld van de Postgres-server. Leest via `az resource`, zodat het ook werkt waar `az postgres` ontbreekt.
pg_veld() { # pg_veld <query>
  veld "$1" resource show -g "$RG" -n "$PG" --resource-type Microsoft.DBforPostgreSQL/flexibleServers
}

pg_status() { pg_veld properties.state; }

# Namen van de jobs met een schema-trigger.
schema_jobs() {
  veld "[?properties.configuration.triggerType=='Schedule'].name" containerapp job list -g "$RG"
}

job_cron() { # job_cron <jobnaam>
  veld properties.configuration.scheduleTriggerConfig.cronExpression containerapp job show -g "$RG" -n "$1"
}

# Stopt met een fout als het publieke IP voor de Realworks-whitelist ontbreekt.
controleer_publiek_ip() {
  local naam
  naam=$(veld name network public-ip show -g "$RG" -n "$PIP")
  if [[ "$naam" != "$PIP" ]]; then
    echo "FOUT: publiek IP $PIP is niet gevonden. Het adres op de Realworks-whitelist is mogelijk weg. Gestopt." >&2
    exit 1
  fi
  echo "publiek IP $PIP: bestaat"
}
