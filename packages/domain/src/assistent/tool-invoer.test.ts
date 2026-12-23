import { describe, expect, it } from "vitest";
import { leesPeriode } from "./tool-invoer";

const VANDAAG = "2026-12-23";
const periode = (invoer: unknown) => {
  const o = leesPeriode(invoer, VANDAAG);
  if (!o.geldig) throw new Error(o.melding);
  return o.periode;
};

describe("leesPeriode", () => {
  it("leest een jaar, een kwartaal en een maand", () => {
    expect(periode({ periode: "2025" })).toEqual({ jaar: 2025, vanMaand: 1, totEnMetMaand: 12, omschrijving: "2025" });
    expect(periode({ periode: "2025-Q2" })).toEqual({ jaar: 2025, vanMaand: 4, totEnMetMaand: 6, omschrijving: "2e kwartaal 2025" });
    expect(periode({ periode: "2025-03" })).toEqual({ jaar: 2025, vanMaand: 3, totEnMetMaand: 3, omschrijving: "maart 2025" });
  });

  it("leest de relatieve periodes ten opzichte van vandaag", () => {
    expect(periode({ periode: "dit-jaar" })).toEqual({ jaar: 2026, vanMaand: 1, totEnMetMaand: 12, omschrijving: "2026" });
    expect(periode({ periode: "vorig-jaar" })).toEqual({ jaar: 2025, vanMaand: 1, totEnMetMaand: 12, omschrijving: "2025" });
    expect(periode({ periode: "dit-kwartaal" })).toEqual({ jaar: 2026, vanMaand: 10, totEnMetMaand: 12, omschrijving: "4e kwartaal 2026" });
    expect(periode({ periode: "deze-maand" })).toEqual({ jaar: 2026, vanMaand: 12, totEnMetMaand: 12, omschrijving: "december 2026" });
  });

  it("kort een lopende periode in tot en met de huidige maand en zegt dat erbij", () => {
    expect(leesPeriode({ periode: "dit-jaar" }, "2026-03-10")).toEqual({
      geldig: true,
      periode: { jaar: 2026, vanMaand: 1, totEnMetMaand: 3, omschrijving: "2026 tot en met maart" },
    });
    expect(leesPeriode({ periode: "2026-Q1" }, "2026-02-10")).toEqual({
      geldig: true,
      periode: { jaar: 2026, vanMaand: 1, totEnMetMaand: 2, omschrijving: "1e kwartaal 2026 tot en met februari" },
    });
  });

  it("let niet op hoofdletters en witruimte", () => {
    expect(periode({ periode: " 2025-q2 " }).omschrijving).toBe("2e kwartaal 2025");
    expect(periode({ periode: "Dit-Jaar" }).jaar).toBe(2026);
  });

  it("gooit alles behalve periode weg, ook een tenant", () => {
    const zonder = leesPeriode({ periode: "2025" }, VANDAAG);
    const met = leesPeriode({ periode: "2025", tenant_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", tenantId: "x", user_id: "y", sql: "drop table" }, VANDAAG);
    expect(met).toEqual(zonder);
    expect(Object.keys(met)).toEqual(["geldig", "periode"]);
  });

  it("weigert een periode in de toekomst of te ver terug", () => {
    expect(leesPeriode({ periode: "2027" }, VANDAAG).geldig).toBe(false);
    expect(leesPeriode({ periode: "2026-Q2" }, "2026-03-10").geldig).toBe(false);
    expect(leesPeriode({ periode: "1999" }, VANDAAG).geldig).toBe(false);
  });

  it("weigert onleesbare invoer met een melding zonder de invoer erin", () => {
    for (const invoer of [null, undefined, "2025", 2025, {}, { periode: 2025 }, { periode: "2025-13" }, { periode: "2025-Q5" }, { periode: "2025-00" }, { periode: "alles" }, { periode: "2025; drop table" }]) {
      const o = leesPeriode(invoer, VANDAAG);
      expect(o.geldig).toBe(false);
      if (!o.geldig) {
        expect(o.melding).toContain("periode");
        expect(o.melding).not.toContain("drop");
      }
    }
  });
});
