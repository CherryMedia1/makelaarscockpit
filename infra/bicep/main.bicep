// Koppelt alle modules tot één omgeving (dev/test/prod) in resourcegroep rg-cockpit-{env}-{regionShort}
targetScope = 'resourceGroup'

@description('Omgeving: dev, test of prod. Komt terug in alle resourcenamen.')
@allowed(['dev', 'test', 'prod'])
param env string

@description('Korte regiocode in alle resourcenamen, bv. neu (North Europe).')
param regionShort string = 'neu'

@description('Azure-regio; voor dit project altijd northeurope.')
param location string = resourceGroup().location

@description('Resource-id van de gedeelde Log Analytics-werkruimte uit shared.bicep.')
param logAnalyticsWorkspaceId string = resourceId('rg-cockpit-shared-${regionShort}', 'Microsoft.OperationalInsights/workspaces', 'log-cockpit-${regionShort}')

@description('Object-id van de menselijke beheerder: Entra-beheerder op Postgres en Key Vault Secrets Officer. Leeg = geen menselijke beheerder.')
param adminObjectId string = ''

@description('UPN (e-mailadres) van de menselijke beheerder; hoort bij adminObjectId.')
param adminPrincipalName string = ''

@description('Maak de NAT Gateway aan (uurkosten). Op false blijft het vaste publieke IP bestaan, maar loopt uitgaand verkeer niet via dat adres. Zet op true zodra Functions of API in Azure Realworks aanroepen.')
param natGatewayEnabled bool = true

@description('Maak de ontwikkel-VM aan (zie docs/handleiding-dev-vm.md). Vereist natGatewayEnabled=true om via het vaste IP naar buiten te gaan.')
param devVmEnabled bool = false

@description('Beheerdersnaam op de ontwikkel-VM.')
param devVmAdminUsername string = 'tim'

@description('Openbare SSH-sleutel voor de ontwikkel-VM (inhoud van ~/.ssh/id_ed25519.pub). Verplicht als devVmEnabled=true.')
param devVmSshPublicKey string = ''

@description('VM-maat van de ontwikkel-VM; moet binnen het vCPU-quotum van de familie vallen.')
param devVmSize string = 'Standard_D2as_v5'

@description('Maak de toolbox-container aan (zie docs/handleiding-toolbox-container.md): shell vanaf het vaste NAT-IP zonder VM. Vereist natGatewayEnabled=true.')
param toolboxEnabled bool = false

@description('Maak de Foundry-resource voor de intake-module aan (ADR-014), in Sweden Central.')
param intakeEnabled bool = false

@description('Capaciteit per Foundry-deployment in duizenden tokens per minuut.')
param foundryCapaciteit object = {
  extractie: 50
  controle: 50
  embedding: 50
  tekst: 30
}

@description('De rol van de managed identity op Foundry is handmatig in de portal toegewezen (route B van de handleiding); Bicep slaat hem dan over.')
param foundryRolHandmatig bool = false

@description('Maak in Foundry het project assistent met de verbinding naar de MCP-server aan (spike #61, ADR-021). Vereist intakeEnabled (de Foundry-resource) en, voor de verbinding, de app-registratie cockpit-mcp-{env} (docs/runbooks/assistent-mcp-dev.md).')
param assistentEnabled bool = false

@description('Proef-MCP-server voor spike #61 (ADR-021): tijdelijk, alleen in dev. Schaalt naar nul; geen vaste kosten.')
param mcpProefEnabled bool = false

@description('Tags voor alle resources.')
param tags object = {
  project: 'makelaarscockpit'
  env: env
}

module identity 'modules/identity.bicep' = {
  name: '${env}-identity'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
  }
}

module network 'modules/network.bicep' = {
  name: '${env}-network'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    natGatewayEnabled: natGatewayEnabled
  }
}

module monitoring 'modules/monitoring.bicep' = {
  name: '${env}-monitoring'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    logAnalyticsWorkspaceId: logAnalyticsWorkspaceId
  }
}

module keyVault 'modules/keyvault.bicep' = {
  name: '${env}-keyvault'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    identityPrincipalId: identity.outputs.principalId
    adminObjectId: adminObjectId
  }
}

module storage 'modules/storage.bicep' = {
  name: '${env}-storage'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    identityPrincipalId: identity.outputs.principalId
  }
}

module serviceBus 'modules/servicebus.bicep' = {
  name: '${env}-servicebus'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    identityPrincipalId: identity.outputs.principalId
  }
}

module postgres 'modules/postgres.bicep' = {
  name: '${env}-postgres'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    natPublicIp: network.outputs.natPublicIp
    identityPrincipalId: identity.outputs.principalId
    identityName: identity.outputs.identityName
    adminObjectId: adminObjectId
    adminPrincipalName: adminPrincipalName
  }
}

module containerAppsEnv 'modules/containerapps-env.bicep' = {
  name: '${env}-containerapps-env'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    subnetId: network.outputs.appsSubnetId
    logAnalyticsWorkspaceId: logAnalyticsWorkspaceId
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
  }
}

module functions 'modules/functions.bicep' = {
  name: '${env}-functions'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    subnetId: network.outputs.functionsSubnetId
    storageAccountName: storage.outputs.storageAccountName
    identityId: identity.outputs.identityId
    identityClientId: identity.outputs.clientId
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
  }
}

module communication 'modules/communication.bicep' = {
  name: '${env}-communication'
  params: {
    env: env
    regionShort: regionShort
    tags: tags
    identityPrincipalId: identity.outputs.principalId
  }
}

module foundry 'modules/foundry.bicep' = if (intakeEnabled) {
  name: '${env}-foundry'
  params: {
    env: env
    tags: tags
    identityPrincipalId: identity.outputs.principalId
    capaciteit: foundryCapaciteit
    rolToewijzen: !foundryRolHandmatig
    assistentEnabled: assistentEnabled && env == 'dev'
    // Tijdens de proef wijst de verbinding naar de proef-server; daarna naar apps/mcp.
    mcpUrl: mcpProefEnabled && env == 'dev' ? mcpProef!.outputs.mcpProefUrl : ''
    // Vaste Application ID URI van de app-registratie cockpit-mcp-{env}; met de tenant erin voldoet hij aan het standaardbeleid van Entra.
    mcpAudience: 'api://${subscription().tenantId}/cockpit-mcp-${env}'
  }
}

module devVm 'modules/devvm.bicep' = if (devVmEnabled) {
  name: '${env}-devvm'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    subnetId: network.outputs.dataSubnetId
    identityId: identity.outputs.identityId
    adminUsername: devVmAdminUsername
    sshPublicKey: devVmSshPublicKey
    vmSize: devVmSize
  }
}

module toolbox 'modules/toolbox.bicep' = if (toolboxEnabled) {
  name: '${env}-toolbox'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    containerAppsEnvironmentId: containerAppsEnv.outputs.containerAppsEnvironmentId
    identityId: identity.outputs.identityId
    identityClientId: identity.outputs.clientId
    keyVaultName: keyVault.outputs.keyVaultName
  }
}

module mcpProef 'modules/mcp-proef.bicep' = if (mcpProefEnabled && env == 'dev') {
  name: '${env}-mcp-proef'
  params: {
    env: env
    regionShort: regionShort
    location: location
    tags: tags
    containerAppsEnvironmentId: containerAppsEnv.outputs.containerAppsEnvironmentId
  }
}

@description('Vast uitgaand IP-adres; dit adres whitelist je bij Realworks (stap 2.8 en 4.3).')
output natPublicIp string = network.outputs.natPublicIp
output keyVaultName string = keyVault.outputs.keyVaultName
output storageAccountName string = storage.outputs.storageAccountName
output serviceBusNamespace string = serviceBus.outputs.serviceBusNamespace
output postgresFqdn string = postgres.outputs.postgresFqdn
output containerAppsEnvironmentId string = containerAppsEnv.outputs.containerAppsEnvironmentId
output functionAppHostName string = functions.outputs.functionAppHostName
output identityClientId string = identity.outputs.clientId
output devVmSshCommand string = devVmEnabled ? devVm!.outputs.sshCommand : ''
output foundryEndpoint string = intakeEnabled ? foundry!.outputs.foundryEndpoint : ''
output assistentProjectEndpoint string = intakeEnabled ? foundry!.outputs.assistentProjectEndpoint : ''
output assistentProjectPrincipalId string = intakeEnabled ? foundry!.outputs.assistentProjectPrincipalId : ''
output mcpProefUrl string = mcpProefEnabled && env == 'dev' ? mcpProef!.outputs.mcpProefUrl : ''
output mailAfzender string = communication.outputs.afzender
