import { useRef, useState, type ComponentProps, type FormEvent } from "react";

import Modal from "./Modal";
import { useApp } from "./context";

/**
 * A form that asks before it saves. The browser checks the fields first, then
 * the question is put; a yes sends the same submit again, so the form's own
 * handler runs unchanged. `skip` lets a submit that saves nothing, such as a
 * preview, go straight through.
 */
export default function ConfirmForm({
  onSubmit,
  skip,
  ...props
}: ComponentProps<"form"> & {
  skip?: (event: FormEvent<HTMLFormElement>) => boolean;
}) {
  const { t } = useApp();
  const confirmed = useRef(false);
  const [asking, setAsking] = useState<HTMLFormElement | null>(null);

  return (
    <>
      <form
        {...props}
        onSubmit={(event) => {
          if (confirmed.current || skip?.(event)) {
            confirmed.current = false;
            onSubmit?.(event);
            return;
          }
          event.preventDefault();
          setAsking(event.currentTarget);
        }}
      />
      {asking && (
        <Modal onClose={() => setAsking(null)}>
          <p className="ask">{t("confirm_save")}</p>
          <div className="toolbar">
            <button
              type="button"
              onClick={() => {
                setAsking(null);
                confirmed.current = true;
                // Not requestSubmit(): older Macs' web views lack it. A
                // dispatched submit event reaches React and never navigates.
                asking.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
              }}
            >
              {t("save")}
            </button>
            <button type="button" className="ghost" onClick={() => setAsking(null)}>
              {t("cancel")}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
