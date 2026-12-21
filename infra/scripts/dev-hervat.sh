#!/usr/bin/env bash
# Zet de dev-omgeving weer aan na dev-pauze.sh.
#
#   dev-hervat.sh            Postgres en VM starten, schema-triggers van de jobs terugzetten,
#                            en de Bicep deployen als de NAT Gateway ontbreekt
#   dev-hervat.sh --deploy   idem, en de Bicep altijd deployen
#
# De deploy herstelt de NAT Gateway volgens natGatewayEnabled in infra/bicep/dev.bicepparam:
# staat die op false, dan komt hij niet terug. Het publieke IP blijft in beide gevallen hetzelfde.
# Na een pauze: docs/handleidingen/realworks-webhook-na-pauze.md.
# De uitvoer bevat alleen resourcenamen en status.
set -euo pipefail

altijd_deployen=false
for arg in "$@"; do
  case "$arg" in
    --deploy) altijd_deployen=true ;;
    -h | --help)
      sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Onbekende optie: $arg (zie --help)" >&2
      exit 1
      ;;
  esac
done

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=infra/scripts/_dev-omgeving.sh
source "$SCRIPTS/_dev-omgeving.sh"

echo "== Postgres starten ($PG) =="
state=$(pg_status)
if [[ "$state" == "Stopped" ]]; then
  az postgres flexible-server start -g "$RG" -n "$PG" --output none
  echo "gestart"
elif [[ "$state" == "Ready" ]]; then
  echo "overgeslagen (draait al; na 7 dagen start Azure hem vanzelf)"
else
  echo "Status is '${state:-niet gevonden}', verwacht Stopped of Ready. Gestopt." >&2
  exit 1
fi
pg_id=$(pg_veld id)
if [[ -n "$(pg_veld "tags.\"$TAG_SINDS\"")" ]]; then
  az tag update --resource-id "$pg_id" --operation Delete --tags "$TAG_SINDS" --output none ||
    echo "tag $TAG_SINDS niet verwijderd; --status meldt dan ten onrechte een pauze" >&2
fi

echo "== Ontwikkel-VM starten ($VM) =="
if [[ -n "$(veld name vm show -g "$RG" -n "$VM")" ]]; then
  az vm start -g "$RG" -n "$VM" --output none && echo "gestart"
else
  echo "overgeslagen (bestaat niet)"
fi

echo "== Bicep deployen ($RG) =="
nat_bestaat=$(veld name network nat gateway show -g "$RG" -n "$NAT")
if $altijd_deployen || [[ -z "$nat_bestaat" ]]; then
  cd "$SCRIPTS/../bicep"
  az deployment group create -g "$RG" -f main.bicep -p dev.bicepparam --query "properties.provisioningState" -o tsv | tr -d '\r'
  if [[ -n "$(veld name network nat gateway show -g "$RG" -n "$NAT")" ]]; then
    echo "NAT Gateway $NAT: bestaat"
  else
    echo "NAT Gateway $NAT: bestaat niet (natGatewayEnabled staat op false); Realworks-calls gaan dan niet via het vaste IP"
  fi
else
  echo "overgeslagen (NAT Gateway bestaat; gebruik --deploy om toch te deployen)"
fi

# Pas nu de jobs: Postgres draait en het vaste IP is terug.
echo "== Schema-triggers van de jobs terugzetten =="
jobs=$(schema_jobs)
if [[ -z "$jobs" ]]; then
  echo "overgeslagen (geen jobs met een schema)"
fi
for job in $jobs; do
  cron=$(job_cron "$job")
  if [[ "$cron" != "$CRON_NOOIT" ]]; then
    echo "$job: overgeslagen (schema staat aan: $cron)"
    continue
  fi
  oud=$(veld "tags.\"$TAG_SCHEMA\"" containerapp job show -g "$RG" -n "$job")
  if [[ -z "$oud" ]]; then
    echo "$job: NIET teruggezet, het oude schema is onbekend. Draai de workflow deploy-apps-dev; die zet het schema uit apps.bicep terug." >&2
    continue
  fi
  job_id=$(veld id containerapp job show -g "$RG" -n "$job")
  if az containerapp job update -g "$RG" -n "$job" --cron-expression "$oud" --output none; then
    az tag update --resource-id "$job_id" --operation Delete --tags "$TAG_SCHEMA" --output none || true
    echo "$job: schema aan ($oud)"
  else
    echo "$job: NIET gelukt; het schema staat nog uit" >&2
  fi
done

echo "== Publiek IP controleren =="
controleer_publiek_ip

echo
echo "Klaar. Loop nu docs/handleidingen/realworks-webhook-na-pauze.md langs."
