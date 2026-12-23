# ADR-022 shadcn/ui als componentlaag in het portaal
Datum: 2026-12-22 · Status: geaccepteerd (Tim, 2026-12-22, issue #66)
## Context
Het portaal (`apps/web`) heeft een handvol eigen componenten (`src/components`). Voor dialogen, menu's, keuzelijsten en tabellen willen we geen eigen toegankelijkheidslogica schrijven. shadcn/ui zet de broncode van componenten in de repo, bovenop Radix. shadcn brengt een eigen set CSS-variabelen mee (`--primary`, `--accent`, `--chart-1..5` enz.) met eigen kleurwaarden; harde regel 9 staat alleen de tokens uit `docs/huisstijl/BRAND.md` toe. Vier namen bestonden al in ons Tailwind-thema: `primary`, `border`, `accent` en `chart-1..5`.

ADR-021 is als concept in gebruik op de branch van issue #61; daarom heeft deze ADR nummer 022.
## Beslissing
1. **shadcn/ui (stijl `radix-nova`, Radix als basis)** is de componentlaag van `apps/web`. Componenten komen met `npx shadcn@latest add <naam>` in `src/components/ui`.
2. **De koppeling staat in `apps/web/src/styles/shadcn-theme.css`**: elke shadcn-variabele verwijst naar een `--mc-*`-token, zonder eigen kleurwaarde. Het bestand is handgeschreven en valt buiten `brand:sync`. `components.json` wijst ernaar, zodat de CLI nieuwe variabelen daar zet en niet in `globals.css`.

   | shadcn | token |
   |---|---|
   | `--background` / `--foreground` | `--mc-color-bg` / `--mc-color-text` |
   | `--card`, `--popover` (+ `-foreground`) | `--mc-color-surface` / `--mc-color-text` |
   | `--primary` / `--primary-foreground` | `--mc-color-primary` / `--mc-color-on-primary` |
   | `--secondary` / `--secondary-foreground` | `--mc-color-primary-subtle` / `--mc-color-primary` |
   | `--muted` / `--muted-foreground` | `--mc-color-surface-sunken` / `--mc-color-text-muted` |
   | `--accent` / `--accent-foreground` | `--mc-color-primary-subtle` / `--mc-color-primary` |
   | `--destructive` | `--mc-fout-base` |
   | `--border` / `--input` / `--ring` | `--mc-color-border` / `--mc-color-border-strong` / `--mc-color-focus` |
   | `--chart-1..5` | `--mc-chart-1..5` |
   | `--sidebar-*` | surface, text, primary, on-primary, primary-subtle, border, focus |

3. **`accent` heeft in Tailwind de shadcn-betekenis**: het hover-vlak van menu-items en ghost-knoppen, dus primary-subtle (BRAND §6). Baksteen blijft bereikbaar via `bg-accent-strong`, `text-accent-text`, `bg-accent-subtle` en `bg-baksteen`. Zou `--accent` naar baksteen wijzen, dan kleurt elke hover baksteen, tegen "accent is schaars" (BRAND §3).
4. **De radius-schaal van de huisstijl blijft** (6/10/16/24 px). shadcn's rekensom op `--radius` nemen we niet over, want de bestaande schermen gebruiken `rounded-md` en `rounded-lg` al.
5. **Geen `.dark`-blok.** De `--mc-color-*`-tokens schakelen zelf om; de `dark:`-variant van Tailwind volgt `[data-theme="dark"]`.
6. **`cn` komt uit `@/lib/utils`.** Die versie kent de typografieschaal (`text-label`, `text-h2` enz.); zonder die lijst ziet `cn` ze als tekstkleur en valt `text-label` weg naast `text-text-muted`. shadcn-componenten importeren uit het pakket `cn`; ESLint weigert dat (`no-restricted-imports`).
7. **Geen lettertype van Google.** `init` voegt Geist via `next/font/google` toe aan `layout.tsx`; dat is teruggedraaid. Sora en Figtree blijven zelf gehost.
## Gevolgen
- Na elke `shadcn add`: de import van `cn` omzetten naar `@/lib/utils` (lint meldt het), en het component nalopen op klassen buiten de tokens (`text-white`, `text-sm`, losse kleurwaarden) en op maten uit BRAND §6 (knop 40 px, kaart radius `lg`, modal radius `xl`).
- Een nieuwe typografie-utility in `globals.css` hoort ook in de lijst in `src/lib/utils.ts`.
- Randen zonder kleurklasse krijgen `--mc-color-border` in plaats van de tekstkleur. Bestaande schermen hadden geen randen zonder kleurklasse.
- De statuskleuren (`--mc-fout-base` enz.) hebben geen donkere variant; dat geldt dus ook voor `destructive` zodra de donkere modus aangaat.
- Onze `rounded-xl` (24 px) is groter dan Tailwinds standaard `rounded-2xl` (16 px). Een shadcn-component dat `rounded-2xl` of groter gebruikt, krijgt bij toevoegen een klasse uit onze schaal.
- Nieuwe pakketten: `cn`, `class-variance-authority`, `radix-ui` (runtime) en `shadcn`, `tw-animate-css` (alleen bij het bouwen). `npm audit` geeft dezelfde meldingen als op `main`.
- Bestaande componenten in `src/components` blijven zoals ze zijn; omzetten is een eigen issue.
