#!/usr/bin/env bash
# Zet de dev-omgeving in de zuinige stand. Hervatten: dev-hervat.sh.
#
#   dev-pauze.sh             schema-triggers van de jobs uit, Postgres, toolbox en VM stoppen
#   dev-pauze.sh --nat-uit   idem, en de NAT Gateway loskoppelen en verwijderen
#   dev-pauze.sh --status    alleen tonen hoe dev erbij staat; wijzigt niets
#
# Het publieke IP blijft altijd bestaan, dus het bij Realworks gewhiteliste adres verandert niet.
# Azure start een gestopte Postgres-server na 7 dagen vanzelf weer op: --status toont de datum.
# Draai dev-hervat.sh vóór een Bicep-deploy; een gestopte server accepteert geen wijzigingen.
# De uitvoer bevat alleen resourcenamen en status.
set -euo pipefail

nat_uit=false
alleen_status=false
for arg in "$@"; do
  case "$arg" in
    --nat-uit) nat_uit=true ;;
    --status) alleen_status=true ;;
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

# shellcheck source=infra/scripts/_dev-omgeving.sh
source "$(dirname "${BASH_SOURCE[0]}")/_dev-omgeving.sh"

toon_status() {
  local state sinds job cron min
  echo "== Status van $RG =="

  state=$(pg_status)
  sinds=$(pg_veld "tags.\"$TAG_SINDS\"")
  echo "Postgres $PG: ${state:-niet gevonden}"
  if [[ "$state" == "Stopped" && -n "$sinds" ]]; then
    echo "  gestopt op $sinds; Azure start hem vanzelf rond $(date -u -d "$sinds + 7 days" +%F)"
  elif [[ "$state" == "Stopped" ]]; then
    echo "  stopdatum onbekend; Azure start hem uiterlijk 7 dagen na het stoppen"
  elif [[ -n "$sinds" ]]; then
    echo "  LET OP: de server draait, maar er is een pauze vastgelegd op $sinds."
    echo "  Waarschijnlijk heeft Azure hem na 7 dagen gestart. Draai dev-pauze.sh opnieuw om hem te stoppen."
  fi

  for job in $(schema_jobs); do
    cron=$(job_cron "$job")
    if [[ "$cron" == "$CRON_NOOIT" ]]; then
      echo "Job $job: schema uit"
    else
      echo "Job $job: schema aan ($cron)"
    fi
  done

  min=$(veld properties.template.scale.minReplicas containerapp show -g "$RG" -n "$WEB")
  echo "Web $WEB: minReplicas ${min:-0}"

  if [[ -n "$(veld name network nat gateway show -g "$RG" -n "$NAT")" ]]; then
    echo "NAT Gateway $NAT: bestaat"
  else
    echo "NAT Gateway $NAT: bestaat niet"
  fi

  state=$(veld "instanceView.statuses[?starts_with(code,'PowerState/')].displayStatus | [0]" vm get-instance-view -g "$RG" -n "$VM")
  echo "VM $VM: ${state:-bestaat niet}"

  controleer_publiek_ip
}

if $alleen_status; then
  toon_status
  exit 0
fi

# Eerst de jobs: zo start er geen run meer terwijl de rest wordt uitgezet.
echo "== Schema-triggers van de jobs uitzetten =="
jobs=$(schema_jobs)
if [[ -z "$jobs" ]]; then
  echo "overgeslagen (geen jobs met een schema)"
fi
for job in $jobs; do
  cron=$(job_cron "$job")
  if [[ "$cron" == "$CRON_NOOIT" ]]; then
    echo "$job: overgeslagen (staat al uit)"
    continue
  fi
  job_id=$(veld id containerapp job show -g "$RG" -n "$job")
  # Het oude schema gaat in een tag, zodat dev-hervat.sh het kan terugzetten.
  if az tag update --resource-id "$job_id" --operation Merge --tags "$TAG_SCHEMA=$cron" --output none &&
    az containerapp job update -g "$RG" -n "$job" --cron-expression "$CRON_NOOIT" --output none; then
    echo "$job: schema uit (was: $cron)"
  else
    echo "$job: NIET gelukt; het schema blijft aan en de run mislukt zolang Postgres gestopt is" >&2
  fi
done

echo "== minReplicas van web controleren ($WEB) =="
min=$(veld properties.template.scale.minReplicas containerapp show -g "$RG" -n "$WEB")
if [[ "${min:-0}" == "0" ]]; then
  echo "0: schaalt naar nul"
else
  echo "LET OP: minReplicas is $min, dus web blijft draaien en kosten. Zet het in infra/bicep/apps.bicep terug op 0."
fi

echo "== Postgres stoppen ($PG) =="
state=$(pg_status)
if [[ "$state" == "Ready" ]]; then
  # De tag vóór het stoppen zetten: een gestopte server accepteert geen wijzigingen.
  pg_id=$(pg_veld id)
  az tag update --resource-id "$pg_id" --operation Merge --tags "$TAG_SINDS=$(date -u +%F)" --output none ||
    echo "stopdatum niet vastgelegd; --status kan de herstartdatum dan niet tonen" >&2
  az postgres flexible-server stop -g "$RG" -n "$PG" --output none
  echo "gestopt; Azure start hem vanzelf rond $(date -u -d '+7 days' +%F)"
else
  echo "overgeslagen (status: ${state:-niet gevonden})"
fi

echo "== NAT Gateway ($NAT) =="
if ! $nat_uit; then
  echo "blijft staan (ongeveer € 28 per maand); gebruik --nat-uit om hem te verwijderen"
elif [[ -n "$(veld name network nat gateway show -g "$RG" -n "$NAT")" ]]; then
  for snet in $(veld "[?natGateway!=null].name" network vnet subnet list -g "$RG" --vnet-name "$VNET"); do
    az network vnet subnet update -g "$RG" --vnet-name "$VNET" -n "$snet" --remove natGateway --output none
    echo "$snet: losgekoppeld"
  done
  # Alleen de gateway zelf, bij naam. Het publieke IP is een aparte resource en blijft staan.
  az network nat gateway delete -g "$RG" -n "$NAT"
  echo "verwijderd"
else
  echo "overgeslagen (bestaat niet)"
fi

echo "== Toolbox-container stoppen ($TOOLBOX) =="
rev=$(veld properties.latestRevisionName containerapp show -g "$RG" -n "$TOOLBOX")
if [[ -n "$rev" ]]; then
  az containerapp revision deactivate -g "$RG" -n "$TOOLBOX" --revision "$rev" --output none && echo "gestopt"
else
  echo "overgeslagen (bestaat niet)"
fi

echo "== Ontwikkel-VM dealloceren ($VM) =="
if [[ -n "$(veld name vm show -g "$RG" -n "$VM")" ]]; then
  az vm deallocate -g "$RG" -n "$VM" --output none && echo "gedealloceerd (alleen de schijf kost nog iets)"
else
  echo "overgeslagen (bestaat niet)"
fi

echo "== Publiek IP controleren =="
controleer_publiek_ip

echo
echo "Klaar. Wat doorloopt: Postgres-opslag, publiek IP, Service Bus en Container Registry."
echo "Hervatten: infra/scripts/dev-hervat.sh. Stand bekijken: infra/scripts/dev-pauze.sh --status."
