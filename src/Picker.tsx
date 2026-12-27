import { useState } from "react";

import Icon, { type IconName } from "./Icon";
import Modal from "./Modal";
import { useApp } from "./context";
import { matchesSearch } from "./db";

interface PickerItem {
  id: number;
  /** What the row reads as. A search is matched against it, `plate`, `sub` and `search`. */
  text: string;
  /** A car's plate, beside its name: what tells two of the same model apart. */
  plate?: string | null;
  sub?: string | null;
  /** Found by the search too, but not shown on the row. */
  search?: string;
}

function PickName({ item }: { item: PickerItem }) {
  return (
    <span className="name">
      {item.text}
      {item.plate && <span className="plate-badge">{item.plate}</span>}
    </span>
  );
}

/**
 * Choosing one record out of many. The field itself is a card that stays blank
 * until something is picked; clicking it opens a list with a search box, so a
 * shop with hundreds of clients does not scroll a dropdown to find one.
 */
export default function Picker({
  name,
  label,
  items,
  value,
  onPick,
  locked = false,
  icon,
  required = false,
}: {
  /** Set to carry the choice in a plain form; omit when state is enough. */
  name?: string;
  label: string;
  items: PickerItem[];
  value: number | null;
  onPick: (id: number) => void;
  /** Show the choice but do not let it be changed. */
  locked?: boolean;
  /** Optional leading icon to distinguish party types at a glance. */
  icon?: IconName;
  /** Visually mark required pickers on forms. */
  required?: boolean;
}) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const chosen = items.find((i) => i.id === value);

  const shown = q.trim()
    ? items.filter((i) => matchesSearch(`${i.text} ${i.plate ?? ""} ${i.sub ?? ""} ${i.search ?? ""}`, q))
    : items;

  return (
    <>
      <button
        type="button"
        className={`party pick${locked ? " locked" : ""}${chosen ? " chosen" : ""}`}
        disabled={locked}
        onClick={() => setOpen(true)}
      >
        <span className="pick-head">
          <span className="role">
            {icon && <Icon name={icon} size={13} />}
            {label}
            {required && <span className="req" aria-hidden="true">*</span>}
          </span>
          {!locked && <Icon name="down" size={14} className="pick-chevron" />}
        </span>
        {chosen ? (
          <>
            <PickName item={chosen} />
            {chosen.sub && <span className="sub">{chosen.sub}</span>}
          </>
        ) : (
          <span className="name empty">{t("choose")}</span>
        )}
      </button>
      {name && <input type="hidden" name={name} value={value ?? ""} />}

      {open && (
        <Modal
          onClose={() => {
            setOpen(false);
            setQ("");
          }}
        >
          <h2>{label}</h2>
          <input
            className="search"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("search")}
            aria-label={t("search")}
          />
          <ul className="picklist">
            {shown.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className={i.id === value ? "chosen" : undefined}
                  onClick={() => {
                    onPick(i.id);
                    setOpen(false);
                    setQ("");
                  }}
                >
                  <PickName item={i} />
                  {i.sub && <span className="sub">{i.sub}</span>}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="none">{t("no_results")}</li>}
          </ul>
        </Modal>
      )}
    </>
  );
}
