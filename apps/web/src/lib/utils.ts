import { createCn } from "cn/config";

// De typografieschaal uit BRAND.md §4 (globals.css) heet text-*, net als tekstkleuren.
// Zonder deze lijst ziet cn ze als kleur en valt text-label weg naast text-text-muted.
const typografie = ["display", "h1", "h2", "h3", "h4", "kpi", "body-lg", "body", "body-sm", "label", "caption", "overline"];

export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: typografie }] } },
});
