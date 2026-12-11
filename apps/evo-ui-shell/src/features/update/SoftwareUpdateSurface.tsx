// SoftwareUpdateSurface - the Software update view.
//
// The view is the device's in-app updater (./UpdaterPanel.tsx), on the
// system.updater verbs alone: the channel the device has recorded, where
// the last run stands, what the last check offered, a check, an apply that
// asks first, and the update channel. The view adds no control of its own.

import { DownloadCloud } from "lucide-preact";
import { UpdaterPanel } from "./UpdaterPanel";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";

export function SoftwareUpdateSurface() {
  useLocale();
  return (
    <section className="feature-surface">
      <header className="feature-head">
        <span className="coming-soon-icon" aria-hidden>
          <DownloadCloud size={20} />
        </span>
        <div>
          <h3>{t("update.title")}</h3>
          <p className="feature-description">{t("update.lede")}</p>
        </div>
      </header>
      <UpdaterPanel />
    </section>
  );
}
