import { describe, expect, it } from "vitest";
import { verkoopKpi, type KpiRegel } from "./kpi";

const regel = (o: Partial<KpiRegel>): KpiRegel => ({
  soort: "koop", aandeel: 1, verkoopdatum: null, omzetMaand: null, verkoopprijs: 121000, courtage: { soort: "vast", bedrag: 1210 }, opstartnota: 0, ...o,
});

// Elke standaardregel: courtage 1.210 incl. btw = 1.000 excl. btw. Dezelfde gevallen als in dashboard.test.ts.
const regels: KpiRegel[] = [
  regel({ verkoopdatum: "2026-01-10", omzetMaand: "2026-02-01" }),
  regel({ verkoopdatum: "2026-01-20", omzetMaand: "2026-03-01" }),
  regel({ soort: "split", aandeel: 0.5, verkoopdatum: "2026-02-05", omzetMaand: "2026-03-01" }),
  regel({ soort: "split", aandeel: 0.5, verkoopdatum: "2026-02-05", omzetMaand: "2026-03-01" }),
  regel({ soort: "taxatie", verkoopprijs: null, courtage: null, opstartnota: 605, verkoopdatum: "2026-02-11", omzetMaand: "2026-02-01" }),
  regel({ verkoopdatum: "2025-01-15", omzetMaand: "2025-02-01" }),
  regel({ verkoopdatum: "2025-12-15", omzetMaand: "2026-01-01" }),
  regel({ verkoopdatum: "2026-03-02", omzetMaand: null }),
  regel({ verkoopdatum: "2026-03-05", omzetMaand: "2026-04-01", courtage: null }),
];
const doelen = [{ jaar: 2026, maand: 1, waarde: 1500 }, { jaar: 2026, maand: 2, waarde: 1500 }];
const p = (vanMaand: number, totEnMetMaand: number, jaar = 2026) => ({ jaar, vanMaand, totEnMetMaand, omschrijving: "proef" });

describe("verkoopKpi", () => {
  it("geeft over een jaar dezelfde kerncijfers als het dashboard", () => {
    expect(verkoopKpi(regels, doelen, p(1, 3))).toEqual({
      periode: "proef",
      aantalVerkocht: 5,
      omzetExBtw: 4500,
      verkochteOmzetExBtw: 4500,
      doelOmzetExBtw: 3000,
      zelfdePeriodeVorigJaar: { aantalVerkocht: 1, omzetExBtw: 1000, verkochteOmzetExBtw: 1000 },
    });
  });

  it("rekent een maand en een kwartaal over alleen die maanden", () => {
    const februari = verkoopKpi(regels, doelen, p(2, 2));
    expect(februari.aantalVerkocht).toBe(1);
    expect(februari.omzetExBtw).toBe(1500);
    expect(februari.verkochteOmzetExBtw).toBe(1500);
    expect(februari.doelOmzetExBtw).toBe(1500);
    expect(februari.zelfdePeriodeVorigJaar).toEqual({ aantalVerkocht: 0, omzetExBtw: 1000, verkochteOmzetExBtw: 0 });
    expect(verkoopKpi(regels, doelen, p(10, 12, 2025)).aantalVerkocht).toBe(1);
  });

  it("telt een gedeelde verkoop naar aandeel, samen één woning, en een taxatie niet als woning", () => {
    expect(verkoopKpi(regels, doelen, p(2, 2)).aantalVerkocht).toBe(1);
  });

  it("geeft nullen voor een lege periode en null als er geen doel is vastgelegd", () => {
    expect(verkoopKpi(regels, doelen, p(1, 12, 2020))).toEqual({
      periode: "proef",
      aantalVerkocht: 0,
      omzetExBtw: 0,
      verkochteOmzetExBtw: 0,
      doelOmzetExBtw: null,
      zelfdePeriodeVorigJaar: { aantalVerkocht: 0, omzetExBtw: 0, verkochteOmzetExBtw: 0 },
    });
    expect(verkoopKpi([], [], p(1, 12)).aantalVerkocht).toBe(0);
  });

  it("rondt bedragen af op centen", () => {
    const k = verkoopKpi([regel({ verkoopdatum: "2026-01-10", omzetMaand: "2026-01-01", courtage: { soort: "vast", bedrag: 1000 } })], [], p(1, 1));
    expect(k.omzetExBtw).toBe(826.45);
  });

  it("bevat geen tekst behalve de omschrijving van de periode", () => {
    const tekstvelden = (waarde: unknown, pad = ""): string[] =>
      typeof waarde === "string" ? [pad] : waarde && typeof waarde === "object" ? Object.entries(waarde).flatMap(([k, v]) => tekstvelden(v, `${pad}.${k}`)) : [];
    expect(tekstvelden(verkoopKpi(regels, doelen, p(1, 12)))).toEqual([".periode"]);
  });
});
