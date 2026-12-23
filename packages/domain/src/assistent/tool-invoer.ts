// Invoer van de tool verkoop_kpi. Een taalmodel vult deze parameters in, dus alles wat hier binnenkomt is onbetrouwbaar:
// alleen `periode` wordt gelezen, al het andere (ook een tenant) wordt weggegooid (ADR-021, punt 3).

export type Periode = {
  jaar: number;
  /** Eerste maand (1-12) die meetelt. */
  vanMaand: number;
  /** Laatste maand (1-12) die meetelt; bij een lopende periode de huidige maand. */
  totEnMetMaand: number;
  omschrijving: string;
};

export type PeriodeUitkomst = { geldig: true; periode: Periode } | { geldig: false; melding: string };

/** Uitleg van de toegestane waarden; dezelfde tekst gaat naar het model in de toolbeschrijving. */
export const PERIODE_UITLEG = "periode is een jaar (2026), een kwartaal (2026-Q1), een maand (2026-03) of dit-jaar, vorig-jaar, dit-kwartaal of deze-maand";

const EERSTE_JAAR = 2000;
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** `vandaag` als 'JJJJ-MM-DD' in Nederlandse tijd. */
export function leesPeriode(invoer: unknown, vandaag: string): PeriodeUitkomst {
  const ongeldig: PeriodeUitkomst = { geldig: false, melding: `Onbekende periode: ${PERIODE_UITLEG}.` };
  const ruw = typeof invoer === "object" && invoer !== null && !Array.isArray(invoer) ? (invoer as Record<string, unknown>).periode : undefined;
  if (typeof ruw !== "string") return ongeldig;
  const tekst = ruw.trim().toLowerCase();

  const ditJaar = Number(vandaag.slice(0, 4));
  const dezeMaand = Number(vandaag.slice(5, 7));
  const kwartaalVan = (maand: number) => Math.floor((maand - 1) / 3) + 1;

  let jaar: number;
  let kwartaal: number | null = null;
  let maand: number | null = null;
  let m: RegExpExecArray | null;
  if (tekst === "dit-jaar") jaar = ditJaar;
  else if (tekst === "vorig-jaar") jaar = ditJaar - 1;
  else if (tekst === "dit-kwartaal") [jaar, kwartaal] = [ditJaar, kwartaalVan(dezeMaand)];
  else if (tekst === "deze-maand") [jaar, maand] = [ditJaar, dezeMaand];
  else if ((m = /^(\d{4})$/.exec(tekst))) jaar = Number(m[1]);
  else if ((m = /^(\d{4})-q([1-4])$/.exec(tekst))) [jaar, kwartaal] = [Number(m[1]), Number(m[2])];
  else if ((m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(tekst))) [jaar, maand] = [Number(m[1]), Number(m[2])];
  else return ongeldig;

  const vanMaand = maand ?? (kwartaal ? kwartaal * 3 - 2 : 1);
  const eindMaand = maand ?? (kwartaal ? kwartaal * 3 : 12);
  if (jaar < EERSTE_JAAR || jaar > ditJaar || (jaar === ditJaar && vanMaand > dezeMaand)) {
    return { geldig: false, melding: `De periode ligt in de toekomst of te ver terug: ${PERIODE_UITLEG}.` };
  }

  const totEnMetMaand = jaar === ditJaar ? Math.min(eindMaand, dezeMaand) : eindMaand;
  const naam = maand ? `${MAANDEN[maand - 1]} ${jaar}` : kwartaal ? `${kwartaal}e kwartaal ${jaar}` : String(jaar);
  const omschrijving = totEnMetMaand < eindMaand ? `${naam} tot en met ${MAANDEN[totEnMetMaand - 1]}` : naam;
  return { geldig: true, periode: { jaar, vanMaand, totEnMetMaand, omschrijving } };
}
