// Kerncijfers over een periode voor de tool verkoop_kpi van de assistent (ADR-021, punt 6). Dezelfde definities als het
// dashboard "Verkoop en omzet", maar alleen aggregaten: de invoer heeft geen adres en geen makelaar, en de uitkomst
// bevat geen tekst behalve de omschrijving van de periode.
import type { Periode } from "../assistent/tool-invoer";
import { verkoopDashboard, type Doel } from "./dashboard";
import type { VerkoopRegel } from "./excel-import";

export type KpiRegel = Pick<VerkoopRegel, "soort" | "aandeel" | "verkoopdatum" | "omzetMaand" | "verkoopprijs" | "courtage" | "opstartnota">;

type Cijfers = {
  /** Koop, split en nieuwbouw, geteld naar aandeel, in de maand van verkoop. */
  aantalVerkocht: number;
  /** Omzet excl. btw in de maand van passeren. */
  omzetExBtw: number;
  /** Omzet excl. btw in de maand van verkoop. */
  verkochteOmzetExBtw: number;
};

export type VerkoopKpi = Cijfers & {
  periode: string;
  /** Doelstelling voor de omzet over dezelfde maanden; null als er geen doel is vastgelegd. */
  doelOmzetExBtw: number | null;
  zelfdePeriodeVorigJaar: Cijfers;
};

const opCenten = (bedrag: number) => Math.round(bedrag * 100) / 100;

export function verkoopKpi(regels: readonly KpiRegel[], doelen: readonly Doel[], periode: Periode): VerkoopKpi {
  const d = verkoopDashboard({
    regels: regels.map((r) => ({ ...r, adres: null, makelaar: "", passeerdatum: null, notaVerstuurd: false })),
    doelen: [...doelen],
    jaar: periode.jaar,
    totEnMetMaand: 12,
  });
  const som = (rij: readonly (number | null)[]) => rij.slice(periode.vanMaand - 1, periode.totEnMetMaand).reduce<number>((t, w) => t + (w ?? 0), 0);
  const cijfers = (reeks: "ditJaar" | "vorigJaar"): Cijfers => ({
    aantalVerkocht: opCenten(som(d.verkochtPerMaand[reeks])),
    omzetExBtw: opCenten(som(d.omzetPerMaand[reeks])),
    verkochteOmzetExBtw: opCenten(som(d.verkochteOmzetPerMaand[reeks])),
  });
  const doelMaanden = d.omzetPerMaand.doel.slice(periode.vanMaand - 1, periode.totEnMetMaand);

  return {
    periode: periode.omschrijving,
    ...cijfers("ditJaar"),
    doelOmzetExBtw: doelMaanden.every((w) => w === null) ? null : opCenten(doelMaanden.reduce<number>((t, w) => t + (w ?? 0), 0)),
    zelfdePeriodeVorigJaar: cijfers("vorigJaar"),
  };
}
