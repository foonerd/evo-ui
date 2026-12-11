// language - the operator's language on shelf system.locale: the three
// verbs, their payloads, and the decoders for what they answer.
//
// language.get { v: 1 } answers { v, language }, the language in force.
// language.list { v: 1 } answers { v, languages }, the tags a set would
// apply, in the device's order; the language get answers is one of them.
// language.set { v: 1, language } answers the language now in force. The
// choices are the device's list: a tag the list did not name is never
// sent, and the glass carries no list of its own. This is not the
// ui.locale setting the first-boot path follows.

export const LOCALE_SHELF = "system.locale";

export const LANGUAGE_VERBS = {
  set: "language.set",
  get: "language.get",
  list: "language.list"
} as const;

export type LanguagePayload = { v: 1; language: string };

/** The read payload for language.get and language.list. */
export function languageReadPayload(): { v: 1 } {
  return { v: 1 };
}

/** The set payload, or null when the tag is not one the device listed, or
 *  no list was read - nothing is sent. */
export function languagePayload(tag: string, list: ReadonlyArray<string> | null): LanguagePayload | null {
  if (list === null || !list.includes(tag)) return null;
  return { v: 1, language: tag };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The language a get or a set answer names, or null when it names none. */
export function decodeLanguageAnswer(raw: unknown): string | null {
  if (!isObject(raw)) return null;
  const language = raw["language"];
  return typeof language === "string" && language.length > 0 ? language : null;
}

/** The tags the list answers, in its order, or null when the answer is not
 *  a list - no list is not an empty list. */
export function decodeLanguageList(raw: unknown): string[] | null {
  if (!isObject(raw) || !Array.isArray(raw["languages"])) return null;
  return raw["languages"].filter((v): v is string => typeof v === "string" && v.length > 0);
}
