// LanguageSettingsRow - the operator's language on the System group,
// following the device.
//
// On open it reads the language in force and the languages a set would
// apply, once each. The language marked is the one the device answered,
// never the glass's own locale, and when the glass has a catalogue for it
// the screen switches to it through the existing locale switch - so a
// reload that brought back another locale follows the device again. The
// choices are the device's list. Choosing one sends language.set once;
// while a send is in flight the row sends nothing. The answer names the
// language now in force, and that is what the glass marks and shows -
// never the tag that was sent. A language the glass has no catalogue for
// is named in a note and the screen stays as it is. A failed read says
// what could not be read and offers nothing. This row does not write the
// ui.locale setting the first-boot path follows.

import { useEffect, useState } from "preact/hooks";
import { useSystemLocale } from "./useSystemLocale";
import { languagePayload } from "./language";
import { isLocaleId, setLocale, t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";

function languageName(tag: string): string {
  return isLocaleId(tag) ? t(`settings.language.name.${tag}` as never) : tag;
}

export function LanguageSettingsRow() {
  useLocale();
  const { getLanguage, listLanguages, setLanguage } = useSystemLocale();
  const [language, setLanguageState] = useState<string | null>(null);
  const [languageUnread, setLanguageUnread] = useState<boolean>(false);
  const [languages, setLanguages] = useState<string[] | null>(null);
  const [listUnread, setListUnread] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [note, setNote] = useState<string | null>(null);

  // What the device answered is what the row marks, and what the screen
  // shows when the glass can.
  const showAnswered = (tag: string): void => {
    setLanguageState(tag);
    setLanguageUnread(false);
    if (isLocaleId(tag)) {
      setLocale(tag);
    } else {
      setNote(t("settings.language.cannotShow", { tag }));
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const g = await getLanguage();
      if (cancelled) return;
      if (g.ok) {
        showAnswered(g.value);
      } else {
        setLanguageUnread(true);
      }
    })();
    void (async () => {
      const l = await listLanguages();
      if (cancelled) return;
      if (l.ok) {
        setLanguages(l.value);
      } else {
        setListUnread(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Read once when the row opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onChoose = async (tag: string): Promise<void> => {
    if (busy) return;
    if (languagePayload(tag, languages) === null) return;
    setBusy(true);
    setNote(null);
    const r = await setLanguage(tag, languages);
    setBusy(false);
    if (!r.ok) {
      setNote(r.message);
      return;
    }
    showAnswered(r.value);
  };

  return (
    <div className="settings-row">
      <span className="settings-label-text">{t("settings.language.title")}</span>
      {languageUnread ? (
        <p className="feature-description settings-help" role="status">{t("settings.language.unread")}</p>
      ) : null}
      {languages === null ? (
        listUnread ? (
          <p className="feature-description settings-help" role="status">{t("settings.language.listUnread")}</p>
        ) : null
      ) : (
        <div className="stb-seg" role="radiogroup" aria-label={t("settings.language.title")}>
          {languages.map((tag) => (
            <button
              key={tag}
              type="button"
              className={language === tag ? "on" : undefined}
              role="radio"
              aria-checked={language === tag}
              disabled={busy}
              onClick={() => void onChoose(tag)}
            >
              {languageName(tag)}
            </button>
          ))}
        </div>
      )}
      <p className="feature-description settings-help">{t("settings.language.help")}</p>
      {note !== null ? (
        <p className="feature-description settings-help" role="status">{note}</p>
      ) : null}
    </div>
  );
}
