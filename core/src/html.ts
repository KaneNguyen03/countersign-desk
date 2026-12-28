export const escaped = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ] ?? "",
  );

const visibleMarks =
  /[\u061C\u200E\u200F\u202A-\u202E\u2028\u2029\u2066-\u2069\u2800\u3164\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;

const mostCombining = 4;

const codePoint = (character: string) =>
  `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

export const markedDraft = (text: string) => {
  let out = "";
  let combining = 0;
  let hidden: string[] = [];
  const flush = () => {
    if (hidden.length > 0) {
      out += `<span class="char-mark">[${String(hidden.length)} more combining marks: ${hidden.join(" ")}]</span>`;
      hidden = [];
    }
  };
  for (const character of text) {
    if (/\p{M}/u.test(character) && !visibleMarks.test(character)) {
      combining += 1;
      if (combining > mostCombining) {
        hidden.push(codePoint(character));
        continue;
      }
      out += escaped(character);
      continue;
    }
    flush();
    combining = 0;
    out +=
      character === "\n" || character === "\t"
        ? character
        : visibleMarks.test(character)
          ? `<span class="char-mark">[${codePoint(character)}]</span>`
          : escaped(character);
  }
  flush();
  return out;
};
