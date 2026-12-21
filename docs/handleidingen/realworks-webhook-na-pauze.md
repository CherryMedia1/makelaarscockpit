# Handleiding: de Realworks-webhook weer activeren na een pauze

Voor wie: Tim, na `infra/scripts/dev-hervat.sh`. Duur: ongeveer 10 minuten. Stand: 2026-12-21.

**Let op: deze handleiding is nog niet in de praktijk getest.** Het webhook-endpoint is nog niet gebouwd (`apps/functions` bevat alleen een README) en de webhook is nog niet bij Realworks geregistreerd. De stappen in het developer-portal zijn daarom op hoofdlijnen beschreven; vul de precieze schermnamen aan zodra de webhook draait.

## Waarom dit nodig is

- Realworks zet een webhook vanzelf uit na 25 mislukte pogingen. Daarna komen er geen meldingen meer binnen, ook niet als dev weer draait.
- De Function App draait op Flex Consumption en blijft tijdens een pauze bereikbaar. Hij antwoordt met 202 en zet het bericht op Service Bus. De webhook gaat dus alleen uit als de Function App zelf faalt of uit staat.
- De verwerking erachter kan tijdens de pauze niet bij Postgres. Na 5 mislukte pogingen gaat een bericht naar de dead-letter queue.
- Wijzigingen die zo gemist zijn, haalt de sync-job in. De sync is het vangnet.

## Stappen

### 1. Controleer dat dev draait

```bash
bash infra/scripts/dev-pauze.sh --status
```

Klaar als: Postgres `Ready` is, het schema van `job-sync-cockpit-dev-neu` aan staat, en de NAT Gateway en het publieke IP bestaan. Zonder NAT Gateway gaat de sync niet via het vaste IP en weigert Realworks de calls.

### 2. Kijk of de webhook nog aan staat

Developer-portal van Realworks, bij de webhook `cockpit-dev-wonen`. De gegevens staan in `docs/runbooks/realworks-koppeling.md`.

- Staat hij aan: ga naar stap 4.
- Staat hij uit: ga naar stap 3.

### 3. Zet de webhook weer aan

1. Controleer de doel-URL: `https://func-cockpit-dev-neu.azurewebsites.net/api/webhooks/cr/wonen`.
2. Zet de webhook in het portal weer aan. Lukt dat niet, registreer hem dan opnieuw met dezelfde gegevens (`docs/handleiding-realworks-instellingen.md`, stap 6).
3. Wijzig in Realworks een testobject, of wacht op de eerste echte wijziging.

Klaar als: het portal de webhook als actief toont en de eerste aflevering geslaagd is.

### 4. Bekijk de dead-letter queues

In Cloud Shell. De opdracht toont alleen namen en aantallen, geen inhoud van berichten.

Webhookberichten komen op het topic `realworks-events`; de queues zijn van de intake en de bezichtigers-sync.

```bash
az servicebus topic subscription list -g rg-cockpit-dev-neu --namespace-name sb-cockpit-dev-neu --topic-name realworks-events \
  --query "[].{abonnement:name, wachtend:countDetails.activeMessageCount, deadletter:countDetails.deadLetterMessageCount}" -o table
az servicebus queue list -g rg-cockpit-dev-neu --namespace-name sb-cockpit-dev-neu \
  --query "[].{queue:name, wachtend:countDetails.activeMessageCount, deadletter:countDetails.deadLetterMessageCount}" -o table
```

- Dead-letter 0: niets gemist.
- Dead-letter hoger dan 0: de sync in stap 5 haalt de wijzigingen van Realworks in; de berichten zelf hoef je niet opnieuw aan te bieden. Ze blijven wel in de dead-letter queue staan tot iemand ze weghaalt. Opruimen is nog niet geregeld (zie #43).
- Toont de eerste opdracht niets, dan heeft het topic nog geen abonnement en is er nog geen verwerking gebouwd.

### 5. Draai de sync één keer met de hand

```bash
az containerapp job start -g rg-cockpit-dev-neu -n job-sync-cockpit-dev-neu --query name -o tsv
az containerapp job execution list -g rg-cockpit-dev-neu -n job-sync-cockpit-dev-neu \
  --query "[0].{run:name, status:properties.status}" -o table
```

Klaar als: de status `Succeeded` is. Daarna loopt dev weer gelijk met Realworks.

## Als iets niet klopt

| Wat je ziet | Oorzaak | Wat je doet |
|---|---|---|
| Sync mislukt met 403 "buiten het toegestane IP bereik" | NAT Gateway ontbreekt | `bash infra/scripts/dev-hervat.sh --deploy`; controleer `natGatewayEnabled` in `infra/bicep/dev.bicepparam` |
| Sync mislukt direct | Postgres is nog niet `Ready` | wacht een paar minuten en draai stap 5 opnieuw |
| Webhook gaat na het aanzetten weer uit | de Function App antwoordt niet met 202 | bekijk de Function App in de portal; registreer pas opnieuw als die werkt |
| Schema van de sync staat nog uit | het oude schema was onbekend bij het hervatten | draai de workflow deploy-apps-dev |
