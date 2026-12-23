// Integratietest tegen een echte PostgreSQL met alle migraties; draait alleen met DB_INTEGRATIE=1 (zie intake.integratie.test.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leesKpiRegels, ruimTokenGebruikOp, telTokenGebruik } from "./assistent";
import { moduleAan } from "./intake";
import { maakDb, metTenant, type Db } from "./verbinding";

describe.skipIf(!process.env.DB_INTEGRATIE)("assistent in de database", () => {
  let db: Db;
  let a: string, b: string;
  const straks = Math.floor(Date.now() / 1000) + 300;
  const jti = (naam: string) => `${naam}-${Date.now()}-0123456789abcdef`.slice(0, 64);

  beforeAll(async () => {
    db = maakDb();
    const tenant = async (sleutel: string) => (await db.query("insert into tenant (sleutel, naam) values ($1, $1) returning id", [sleutel])).rows[0].id as string;
    a = await tenant(`assistent-test-a-${Date.now()}`);
    b = await tenant(`assistent-test-b-${Date.now()}`);
  });

  afterAll(async () => {
    for (const t of [a, b]) {
      for (const tabel of ["assistent_token_gebruik", "tenant_module", "verkoop_verdeling", "verkoop"]) await db.query(`delete from ${tabel} where tenant_id = $1`, [t]);
      await db.query("delete from tenant where id = $1", [t]);
    }
    await db.end();
  });

  it("kent de module assistent alleen toe aan tenants die hem hebben", async () => {
    expect(await metTenant(db, a, (tx) => moduleAan(tx, a, "assistent"))).toBe(false);
    await db.query("insert into tenant_module (tenant_id, module) values ($1, 'assistent')", [a]);
    expect(await metTenant(db, a, (tx) => moduleAan(tx, a, "assistent"))).toBe(true);
    expect(await metTenant(db, b, (tx) => moduleAan(tx, b, "assistent"))).toBe(false);
    expect(await metTenant(db, b, (tx) => moduleAan(tx, a, "assistent"))).toBe(false);
  });

  it("telt elke aanroep van hetzelfde token één verder", async () => {
    const j = jti("reeks");
    const standen: unknown[] = [];
    for (let i = 0; i < 3; i += 1) standen.push(await metTenant(db, a, (tx) => telTokenGebruik(tx, a, j, straks)));
    expect(standen).toEqual([1, 2, 3]);
  });

  it("geeft bij gelijktijdige aanroepen elke aanroep een eigen stand", async () => {
    const j = jti("tegelijk");
    const standen = await Promise.all(Array.from({ length: 5 }, () => metTenant(db, a, (tx) => telTokenGebruik(tx, a, j, straks))));
    expect([...standen].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("weigert een jti die al bij een andere tenant hoort en laat diens teller staan", async () => {
    const j = jti("gedeeld");
    expect(await metTenant(db, a, (tx) => telTokenGebruik(tx, a, j, straks))).toBe(1);
    expect(await metTenant(db, b, (tx) => telTokenGebruik(tx, b, j, straks))).toBe("andere-tenant");
    expect(await metTenant(db, a, (tx) => telTokenGebruik(tx, a, j, straks))).toBe(2);
  });

  it("laat de transactie bruikbaar na een geweigerde jti", async () => {
    const j = jti("daarna");
    await metTenant(db, a, (tx) => telTokenGebruik(tx, a, j, straks));
    const stand = await metTenant(db, b, async (tx) => {
      expect(await telTokenGebruik(tx, b, j, straks)).toBe("andere-tenant");
      return telTokenGebruik(tx, b, jti("eigen"), straks);
    });
    expect(stand).toBe(1);
  });

  it("houdt de tellers per tenant gescheiden door row-level security, ook zonder filter in de query", async () => {
    const zichtbaar = await metTenant(db, b, async (tx) => (await tx.query("select tenant_id from assistent_token_gebruik")).rows.map((r) => r.tenant_id));
    expect(zichtbaar.length).toBeGreaterThan(0);
    expect(new Set(zichtbaar)).toEqual(new Set([b]));
  });

  it("ruimt alleen tellers op die al meer dan een uur verlopen zijn, en alleen van de eigen tenant", async () => {
    const lang = Math.floor(Date.now() / 1000) - 7200;
    const net = Math.floor(Date.now() / 1000) - 60;
    await metTenant(db, a, async (tx) => {
      await telTokenGebruik(tx, a, jti("lang-verlopen"), lang);
      await telTokenGebruik(tx, a, jti("net-verlopen"), net);
    });
    expect(await metTenant(db, b, (tx) => ruimTokenGebruikOp(tx, a))).toBe(0);
    expect(await metTenant(db, a, (tx) => ruimTokenGebruikOp(tx, a))).toBe(1);
  });

  it("leest regels van het jaar en het jaar ervoor, per aandeel, zonder adres of naam, en alleen van de eigen tenant", async () => {
    const verkoop = (t: string, verkoopdatum: string, omzetMaand: string | null, aandelen: number[]) =>
      metTenant(db, t, async (tx) => {
        const { rows } = await tx.query(
          `insert into verkoop (tenant_id, soort, adres, verkoopdatum, omzet_maand, verkoopprijs, courtage_soort, courtage_bedrag, opstartnota, herkomst)
           values ($1, 'koop', 'Verzonnenstraat 1', $2, $3, 121000, 'vast', 1210, 0, 'handmatig') returning id`,
          [t, verkoopdatum, omzetMaand],
        );
        for (const [i, aandeel] of aandelen.entries()) {
          await tx.query("insert into verkoop_verdeling (tenant_id, verkoop_id, makelaar_naam, aandeel) values ($1, $2, $3, $4)", [t, rows[0].id, `Verzonnen ${i}`, aandeel]);
        }
      });
    await verkoop(a, "2026-02-10", "2026-03-01", [0.5, 0.5]);
    await verkoop(a, "2025-06-01", "2025-07-01", [1]);
    await verkoop(a, "2023-01-01", "2023-02-01", [1]);
    await verkoop(b, "2026-02-10", "2026-03-01", [1]);

    const regels = await metTenant(db, a, (tx) => leesKpiRegels(tx, a, 2026));
    expect(regels).toHaveLength(3);
    expect(regels.map((r) => r.aandeel).sort()).toEqual([0.5, 0.5, 1]);
    expect(Object.keys(regels[0]!).sort()).toEqual(["aandeel", "courtage", "omzetMaand", "opstartnota", "soort", "verkoopdatum", "verkoopprijs"]);
    expect(regels[0]!.courtage).toEqual({ soort: "vast", bedrag: 1210 });
    expect(await metTenant(db, b, (tx) => leesKpiRegels(tx, a, 2026))).toEqual([]);
  });
});
