import { useEffect, useRef, useState } from "react";

import { useApp } from "../context";
import { setShopRules, shopRules } from "../db";
import type { Rules as RuleValues } from "../money";
import RulesForm from "../RulesForm";

/** The shop's late-fee rules, copied onto every contract written from now on. */
export default function Rules({ onDone }: { onDone?: () => void } = {}) {
  const { db, t } = useApp();
  const [rules, setRules] = useState<RuleValues | null>(null);
  const [saved, setSaved] = useState(false);
  const head = useRef<HTMLDivElement>(null);

  useEffect(() => {
    shopRules(db).then(setRules);
  }, [db]);

  // In a dialog, the form arrives after the dialog opened with nothing to
  // focus but its close button: once there, the caret goes to the first field.
  useEffect(() => {
    const dialog = head.current?.closest("dialog");
    if (!rules || !dialog?.querySelector("button.close:focus")) return;
    dialog.querySelector<HTMLElement>("input:not([type=hidden]), textarea")?.focus();
  }, [rules]);

  return (
    <>
      <div className="pagehead" ref={head}>
        <h1>{t("rules")}</h1>
      </div>
      {rules && (
        <RulesForm
          key={JSON.stringify(rules)}
          rules={rules}
          intro={t("rules_new_only")}
          notice={saved ? t("saved") : undefined}
          onSave={async (next) => {
            await setShopRules(db, next);
            setRules(next);
            setSaved(true);
            onDone?.();
          }}
        />
      )}
    </>
  );
}
