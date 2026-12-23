// Queries voor de assistent via de MCP-server (ADR-021). Altijd binnen metTenant, en altijd met een expliciet filter op
// tenant_id. De tenant komt uit het tenant-token, nooit uit invoer van het model.
import type { KpiRegel, VerkoopSoort } from "@makelaarscockpit/domain";
import type { Tx } from "./verbinding";

/**
 * Regels voor de kerncijfers van `jaar` en het jaar ervoor: één regel per aandeel, zonder adres en zonder naam van de
 * makelaar. Bewust een eigen query en niet leesVerkoopregels: wat niet wordt opgehaald, kan niet bij het model komen.
 */
export async function leesKpiRegels(tx: Tx, tenantId: string, jaar: number): Promise<KpiRegel[]> {
  const { rows } = await tx.query(
    `select v.soort, d.aandeel, to_char(v.verkoopdatum, 'YYYY-MM-DD') as verkoopdatum,
            to_char(v.omzet_maand, 'YYYY-MM-DD') as omzet_maand, v.verkoopprijs, v.courtage_soort, v.courtage_fractie,
            v.courtage_bedrag, v.opstartnota
       from verkoop v
       join verkoop_verdeling d on d.verkoop_id = v.id and d.tenant_id = v.tenant_id
      where v.tenant_id = $1
        and (extract(year from v.verkoopdatum) in ($2::int, $2::int - 1) or extract(year from v.omzet_maand) in ($2::int, $2::int - 1))`,
    [tenantId, jaar],
  );
  return rows.map((r) => ({
    soort: r.soort as VerkoopSoort,
    aandeel: Number(r.aandeel),
    verkoopdatum: r.verkoopdatum,
    omzetMaand: r.omzet_maand,
    verkoopprijs: r.verkoopprijs === null ? null : Number(r.verkoopprijs),
    courtage:
      r.courtage_soort === "percentage" ? { soort: "percentage", fractie: Number(r.courtage_fractie) }
      : r.courtage_soort === "vast" ? { soort: "vast", bedrag: Number(r.courtage_bedrag) }
      : null,
    opstartnota: Number(r.opstartnota),
  }));
}

/**
 * Telt één toolaanroep voor een tenant-token en geeft de nieuwe stand. De verhoging is atomair, zodat gelijktijdige
 * aanroepen op meerdere replica's elk een eigen stand krijgen. Hoort de jti al bij een andere tenant, dan is het
 * antwoord "andere-tenant" en verandert er niets. `exp` in seconden sinds 1970.
 */
export async function telTokenGebruik(tx: Tx, tenantId: string, jti: string, exp: number): Promise<number | "andere-tenant"> {
  await tx.query("savepoint token_gebruik");
  try {
    const { rows } = await tx.query(
      `insert into assistent_token_gebruik (jti, tenant_id, verloopt_op) values ($2, $1, to_timestamp($3))
       on conflict (jti) do update set aantal = assistent_token_gebruik.aantal + 1
         where assistent_token_gebruik.tenant_id = $1
       returning aantal`,
      [tenantId, jti, exp],
    );
    await tx.query("release savepoint token_gebruik");
    return rows.length === 1 ? (rows[0].aantal as number) : "andere-tenant";
  } catch (fout) {
    // 42501: de bestaande rij is van een andere tenant en valt buiten de row-level security van deze tenant.
    if ((fout as { code?: string }).code !== "42501") throw fout;
    await tx.query("rollback to savepoint token_gebruik");
    return "andere-tenant";
  }
}

/** Verwijdert tellers van tokens die al meer dan een uur verlopen zijn. Geeft het aantal verwijderde rijen. */
export async function ruimTokenGebruikOp(tx: Tx, tenantId: string): Promise<number> {
  const { rowCount } = await tx.query("delete from assistent_token_gebruik where tenant_id = $1 and verloopt_op < now() - interval '1 hour'", [tenantId]);
  return rowCount ?? 0;
}
