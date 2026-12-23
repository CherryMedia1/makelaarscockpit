-- Assistent via de MCP-server (issue #61, ADR-021): de module per tenant en de gebruiksteller per tenant-token.
-- Er komt hier geen tenant en geen module-rij bij: in de spike staat de module alleen aan voor een verzonnen tenant in
-- dev, en die wordt door een job aangemaakt, niet door een migratie.
alter table tenant_module drop constraint tenant_module_module_check;
alter table tenant_module add constraint tenant_module_module_check check (module in ('intake', 'bezichtigers', 'assistent'));

-- Eén rij per tenant-token (jti). Foundry gebruikt hetzelfde token voor meerdere aanvragen binnen één vraag; de
-- MCP-server telt de toolaanroepen en weigert boven een klein maximum (ADR-021, punt 7). De jti is uniek over alle
-- tenants: een jti die al bij een andere tenant hoort, kan niet opnieuw worden gebruikt.
create table assistent_token_gebruik (
  jti text primary key check (char_length(jti) between 16 and 64),
  tenant_id uuid not null references tenant (id),
  verloopt_op timestamptz not null,
  aantal integer not null default 1 check (aantal >= 1),
  aangemaakt_op timestamptz not null default now()
);
create index assistent_token_gebruik_tenant_verloopt on assistent_token_gebruik (tenant_id, verloopt_op);

alter table assistent_token_gebruik enable row level security;
alter table assistent_token_gebruik force row level security;
create policy tenant_isolatie on assistent_token_gebruik
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
grant select, insert, update, delete on assistent_token_gebruik to cockpit_app;
