/**
 * Tronque une chaîne à `maxLength` unités UTF-16 (limite vérifiée par Discord.js / API Discord)
 * sans jamais couper une paire de surrogates Unicode (ex. emojis dans les noms d'équipes).
 */
export function truncateDiscordText(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;

  const ellipsis = maxLength >= 2 ? "…" : "";
  const budget = maxLength - ellipsis.length;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > budget) break;
    out += ch;
  }
  return `${out}${ellipsis}`;
}
