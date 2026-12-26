import { useState } from "react";
import { errorMessage } from "./errors";
import { relaunch } from "@tauri-apps/plugin-process";
import type { Update } from "@tauri-apps/plugin-updater";

import Modal from "./Modal";
import { backupTo } from "./backup";
import { useApp } from "./context";

/**
 * Asks whether to install a newer release. "Later" leaves the button in the
 * sidebar, which opens this again.
 */
export default function UpdatePrompt({ update, onClose }: { update: Update; onClose: () => void }) {
  const { db, t } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Update now leads to a second step: a backup of the data, which the
  // update waits for. Where it was saved, once it is.
  const [backingUp, setBackingUp] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const install = async () => {
    setBusy(true);
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e, t));
    }
  };

  const backup = async () => {
    setBusy(true);
    setError(null);
    try {
      setSaved(await backupTo(db));
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (backingUp) {
    return (
      <Modal onClose={onClose} locked={busy}>
        <div className="flash alarm update-backup" role="alert">
          <h2>{t("update_backup_title")}</h2>
          <p>{t("update_backup_body")}</p>
          {saved && (
            <p>
              <strong>{t("backup_done")}:</strong> {saved}
            </p>
          )}
        </div>
        {busy && saved && <p className="ask">{t("updating")}</p>}
        {error && <p className="ask">{`${t("err_update_failed")}: ${error}`}</p>}
        <div className="toolbar">
          {saved ? (
            <button type="button" disabled={busy} onClick={install}>
              {t("update_now")}
            </button>
          ) : (
            <button type="button" className="danger" disabled={busy} onClick={backup}>
              {t("update_backup_save")}
            </button>
          )}
          <button type="button" className="ghost" disabled={busy} onClick={onClose}>
            {t("later")}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} locked={busy}>
      <p className="ask">
        {busy
          ? t("updating")
          : error
            ? `${t("err_update_failed")}: ${error}`
            : `${t("update_available")} ${update.version}`}
      </p>
      <div className="toolbar">
        <button type="button" disabled={busy} onClick={() => setBackingUp(true)}>
          {t("update_now")}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          {t("later")}
        </button>
      </div>
    </Modal>
  );
}
