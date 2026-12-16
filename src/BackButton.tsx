import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

import { useApp } from "./context";
import Icon from "./Icon";

/** Returns to whatever page this one was opened from. Sits in a page head. */
export default function BackButton() {
  const { t } = useApp();
  const navigate = useNavigate();

  // Escape does the same, unless something open on the page takes it first:
  // a dialog, a menu, a picker's list. Never from inside a text box, where a
  // stray Escape would throw away what the staff have typed.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const el = event.target as HTMLElement;
      const typing =
        el.isContentEditable ||
        el.tagName === "TEXTAREA" ||
        (el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit)$/.test(el.type));
      // Only a popup's open state: a section or the sidebar left unfolded is
      // not something open on top of the page.
      const open = document.querySelector(
        'dialog[open], details[open], [aria-haspopup][aria-expanded="true"]',
      );
      if (!typing && !open) navigate(-1);
    };
    // Capture: seen before the menu or list closes itself on the same key.
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [navigate]);

  return (
    <span className="lead">
      <button className="ghost" onClick={() => navigate(-1)}>
        <Icon name="back" />
        {t("back")}
      </button>
    </span>
  );
}
