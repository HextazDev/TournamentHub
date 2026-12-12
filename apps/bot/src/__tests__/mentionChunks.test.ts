import { describe, it, expect } from "vitest";
import { chunkUserMentions } from "../utils/mentionChunks";

const render = (mentions: string) => `Rappel : ${mentions}`;
const ids = (count: number, length = 18) =>
  Array.from({ length: count }, (_, i) => String(i).padStart(length, "1"));

describe("chunkUserMentions", () => {
  it("renvoie un seul lot quand tout tient dans un message", () => {
    expect(chunkUserMentions(["111111111111111111", "222222222222222222"], render, { maxUsers: 100, maxLength: 2000 })).toEqual([
      ["111111111111111111", "222222222222222222"],
    ]);
  });

  it("ne renvoie aucun lot sans capitaine", () => {
    expect(chunkUserMentions([], render, { maxUsers: 100, maxLength: 2000 })).toEqual([]);
  });

  it("coupe au plafond de mentions autorisées par message", () => {
    const chunks = chunkUserMentions(ids(250), render, { maxUsers: 100, maxLength: 100_000 });
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(ids(250));
  });

  it("coupe avant que le texte rendu ne dépasse la longueur maximale", () => {
    const chunks = chunkUserMentions(ids(10), render, { maxUsers: 100, maxLength: 80 });
    for (const chunk of chunks) {
      expect(render(chunk.map((id) => `<@${id}>`).join(" ")).length).toBeLessThanOrEqual(80);
    }
    expect(chunks.flat()).toEqual(ids(10));
  });

  it("garde seul un capitaine dont la mention dépasse déjà la limite, sans boucler", () => {
    expect(chunkUserMentions(["123456789012345678"], render, { maxUsers: 100, maxLength: 5 })).toEqual([["123456789012345678"]]);
  });
});
