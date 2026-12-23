// Microsoft Foundry (AIServices) in Sweden Central voor de intake-module (ADR-014): modellen en Content Understanding in één resource,
// alleen Data Zone Standard (EU), geen lokale sleutels; de managed identity krijgt Cognitive Services User
param env string

@description('Korte regiocode van de Foundry-regio in de resourcenaam: sdc (Sweden Central).')
param regionShort string = 'sdc'

@description('Regio van de Foundry-resource; Content Understanding is niet beschikbaar in North Europe (ADR-014).')
param location string = 'swedencentral'
param tags object = {}

@description('Principal-id van de managed identity die modellen en Content Understanding aanroept.')
param identityPrincipalId string

@description('Ken de rol Cognitive Services User toe aan de managed identity. Uit als die rol al handmatig is toegewezen (handleiding-intake-azure.md, route B): Azure staat geen tweede toewijzing van dezelfde rol toe.')
param rolToewijzen bool = true

@description('Capaciteit per deployment in duizenden tokens per minuut (quota per subscription en regio).')
param capaciteit object = {
  extractie: 50
  controle: 50
  embedding: 50
  tekst: 30
}

@description('Maak het project assistent aan (spike #61, ADR-021): eigen project en eigen identiteit voor de assistent, los van intake.')
param assistentEnabled bool = false

@description('Adres van de MCP-server waar de assistent zijn tool aanroept (eindigt op /mcp). Leeg = geen verbinding.')
param mcpUrl string = ''

@description('Application ID URI van de app-registratie van de MCP-API; Foundry vraagt met de projectidentiteit een token voor deze audience.')
param mcpAudience string = ''

// Logische namen in de code (ADR-014): wisselen van model is een wijziging hier plus een run van de evaluatieset.
var deployments = [
  {
    naam: 'extractie'
    model: 'gpt-5.4'
    versie: '2026-03-05'
    capaciteit: capaciteit.extractie
  }
  {
    naam: 'controle'
    model: 'gpt-5.4-mini'
    versie: '2026-03-17'
    capaciteit: capaciteit.controle
  }
  {
    // Woningteksten (ADR-016); deelt het quotum voor gpt-5.4 in de datazone met extractie.
    naam: 'tekst'
    model: 'gpt-5.4'
    versie: '2026-03-05'
    capaciteit: capaciteit.tekst
  }
  {
    // Content Understanding vraagt een embeddingmodel naast het completion-model.
    naam: 'embedding'
    model: 'text-embedding-3-large'
    versie: '1'
    capaciteit: capaciteit.embedding
  }
]

var cognitiveServicesUserRoleId = 'a97b65f3-24c7-4388-baec-2e87135dc908'

resource foundry 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: 'aif-cockpit-${env}-${regionShort}'
  location: location
  tags: tags
  kind: 'AIServices'
  sku: {
    name: 'S0'
  }
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    customSubDomainName: 'aif-cockpit-${env}-${regionShort}'
    allowProjectManagement: true
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      defaultAction: 'Allow'
    }
  }
}

resource project 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = {
  parent: foundry
  name: 'intake'
  location: location
  tags: tags
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    displayName: 'Intake'
    description: 'Intake-module: extractie woningprofiel en woningtekst (ADR-013, ADR-014).'
  }
}

// Deployments binnen één account één voor één aanmaken; parallel geeft conflicten. Ook het project is een bewerking op
// het account: zonder dependsOn lopen project en eerste deployment tegelijk en faalt de deploy met RequestConflict.
@batchSize(1)
resource modelDeployments 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = [
  for d in deployments: {
    parent: foundry
    name: d.naam
    dependsOn: [
      project
    ]
    sku: {
      name: 'DataZoneStandard'
      capacity: d.capaciteit
    }
    properties: {
      model: {
        format: 'OpenAI'
        name: d.model
        version: d.versie
      }
      versionUpgradeOption: 'NoAutoUpgrade'
    }
  }
]

// Project voor de assistent (spike #61, ADR-021). De system-assigned identiteit van dit project is de aanroeper die de
// MCP-server op zijn allowlist zet; het project intake komt daar dus niet op. Na de deployments aanmaken (zie hierboven).
resource assistentProject 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = if (assistentEnabled) {
  parent: foundry
  name: 'assistent'
  location: location
  tags: tags
  dependsOn: [
    modelDeployments
  ]
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    displayName: 'Assistent'
    description: 'Assistent in het portaal: agent met MCP-tool (ADR-021).'
  }
}

// Verbinding van het project naar de MCP-server. Foundry haalt met de projectidentiteit een Entra-token voor mcpAudience
// en stuurt dat mee bij tool discovery en toolaanroepen. Geen secret: de verbinding bevat alleen het adres en de audience.
// authType ProjectManagedIdentity en audience staan nog niet in de Bicep-typen (zelfde onderdrukking als het Microsoft-voorbeeld).
resource mcpVerbinding 'Microsoft.CognitiveServices/accounts/projects/connections@2025-04-01-preview' = if (assistentEnabled && !empty(mcpUrl) && !empty(mcpAudience)) {
  parent: assistentProject
  name: 'mcp-cockpit'
  properties: {
    category: 'RemoteTool'
    target: mcpUrl
    #disable-next-line BCP036
    authType: 'ProjectManagedIdentity'
    #disable-next-line BCP037
    audience: mcpAudience
    isSharedToAll: true
    metadata: {
      ApiType: 'Azure'
    }
  }
}

resource identityUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (rolToewijzen) {
  name: guid(foundry.id, identityPrincipalId, cognitiveServicesUserRoleId)
  scope: foundry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesUserRoleId)
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output foundryName string = foundry.name
output foundryEndpoint string = foundry.properties.endpoint
output projectName string = project.name
output assistentProjectEndpoint string = assistentEnabled ? 'https://${foundry.name}.services.ai.azure.com/api/projects/assistent' : ''
output assistentProjectPrincipalId string = assistentEnabled ? assistentProject!.identity.principalId : ''
