// Proef-MCP-server voor spike #61 (ADR-021): meldt welke headers Foundry meestuurt. Tijdelijk en alleen in dev.
// Publieke ingress in de bestaande omgeving, schaalt naar nul: geen vaste kosten en geen nieuw netwerkonderdeel.
// Zonder managed identity, registry of secrets: de container kan nergens bij en geeft alleen headernamen terug.
param env string

@description('Korte regiocode in alle resourcenamen, bv. neu (North Europe).')
param regionShort string = 'neu'
param location string
param tags object = {}

@description('Resource-id van de Container Apps Environment.')
param containerAppsEnvironmentId string

resource mcpProef 'Microsoft.App/containerApps@2026-01-01' = {
  name: 'ca-mcpproef-cockpit-${env}-${regionShort}'
  location: location
  tags: tags
  properties: {
    environmentId: containerAppsEnvironmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'mcp-proef'
          // Zelfde basis als de Dockerfiles van de apps; het script komt mee als omgevingsvariabele (patroon van de toolbox),
          // zodat de proef geen eigen image en geen stap in de deploy-workflow nodig heeft.
          image: 'docker.io/library/node:22-alpine'
          command: [
            '/bin/sh'
            '-c'
            'echo "$MCP_PROEF_SERVER" | base64 -d > /tmp/server.mjs && exec node /tmp/server.mjs'
          ]
          env: [
            {
              name: 'PORT'
              value: '8080'
            }
            {
              name: 'MCP_PROEF_SERVER'
              value: base64(loadTextContent('../../scripts/mcp-proef-server.mjs'))
            }
          ]
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          probes: [
            {
              type: 'Readiness'
              httpGet: {
                path: '/health'
                port: 8080
              }
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        // Start bij de eerste aanvraag en stopt na enkele minuten stilte.
        minReplicas: 0
        maxReplicas: 1
      }
    }
  }
}

output mcpProefUrl string = 'https://${mcpProef.properties.configuration.ingress.fqdn}/mcp'
