import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

/**
 * A field to type into that only keeps one of its options: typing narrows the
 * list under it, and leaving the field settles on the option typed, the only
 * one left, or the one it held before. Faster than scrolling a long list.
 */
export default function ComboBox({
  options,
  filter,
  defaultValue = "",
  name,
  placeholder,
  empty,
  "aria-label": ariaLabel,
}: {
  options: string[];
  /** The options that match what is typed, best first. */
  filter: (typed: string) => string[];
  defaultValue?: string;
  name: string;
  placeholder?: string;
  /** Shown in the list when nothing matches what is typed. */
  empty?: string;
  "aria-label"?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [text, setText] = useState(defaultValue);
  // Whether the list shows every option (just opened) or what is typed.
  const [typed, setTyped] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  const shown = typed && text.trim() ? filter(text) : options;

  const choose = (next: string) => {
    setValue(next);
    setText(next);
    setTyped(false);
    setOpen(false);
  };

  // What the field settles on when left: the option written out, the only
  // match, nothing when cleared, else what it held before.
  const settle = () => {
    const words = text.trim();
    if (!words) return choose("");
    if (options.includes(words)) return choose(words);
    const matches = filter(words);
    choose(matches.length === 1 ? matches[0] : value);
  };

  const show = () => {
    setTyped(false);
    setActive(Math.max(0, options.indexOf(value)));
    setOpen(true);
  };

  // Placed against the window, as <Select> does, so a dialog does not cut it off.
  useLayoutEffect(() => {
    if (!open || !box.current || !list.current) return;
    const at = box.current.getBoundingClientRect();
    const el = list.current;
    const gap = 4;
    el.style.minWidth = `${at.width}px`;
    el.style.left = `${Math.max(gap, Math.min(at.left, innerWidth - el.offsetWidth - gap))}px`;
    const below = innerHeight - at.bottom - gap;
    const opensBelow = el.offsetHeight <= below || below >= at.top;
    el.dataset.side = opensBelow ? "bottom" : "top";
    el.style.top = opensBelow
      ? `${at.bottom + gap}px`
      : `${Math.max(gap, at.top - gap - el.offsetHeight)}px`;
  }, [open, shown.length]);

  useEffect(() => {
    if (!open) return;
    const moved = (event: Event) => {
      // A resize targets the window, which is no Node: contains() would throw.
      const target = event.target;
      if (!(target instanceof Node && list.current?.contains(target))) setOpen(false);
    };
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [open]);

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = shown.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show();
      setActive((at) => Math.max(0, Math.min(last, at + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && open) {
      // Picks from the list instead of sending the form.
      event.preventDefault();
      if (shown[active]) choose(shown[active]);
      else settle();
    } else if (event.key === "Enter" && text !== value) {
      // The list closed (a scroll or resize) on text not yet settled: settle
      // it first, so the form does not send the option held before.
      event.preventDefault();
      settle();
    } else if (event.key === "Escape" && open) {
      // Closes the list only, not the dialog the field sits in.
      event.preventDefault();
      event.stopPropagation();
      setText(value);
      setTyped(false);
      setOpen(false);
    }
  };

  return (
    <span className="select combo" ref={box}>
      <input
        ref={input}
        className="combo-input"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        onFocus={(e) => {
          e.currentTarget.select();
          show();
        }}
        // Focused already (a pick keeps the focus): select the text again, so
        // typing replaces the option instead of adding to it.
        onClick={(e) => {
          if (open) return;
          e.currentTarget.select();
          show();
        }}
        onChange={(e) => {
          setText(e.target.value);
          setTyped(true);
          setActive(0);
          setOpen(true);
        }}
        onBlur={settle}
        onKeyDown={onKeyDown}
      />
      {/* What the form sends: always one of the options, or nothing. */}
      <input type="hidden" name={name} value={value} />
      {open && (shown.length > 0 || empty) && (
        <ul className="select-list" role="listbox" id={id} ref={list} aria-label={ariaLabel}>
          {shown.map((o, i) => (
            <li
              key={o}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o === value}
              className={i === active ? "active" : undefined}
              onPointerEnter={() => setActive(i)}
              // Before the field loses focus, so leaving it does not settle first.
              onPointerDown={(event) => {
                event.preventDefault();
                choose(o);
              }}
              // Inside a label, the click would otherwise focus its first field.
              onClick={(event) => event.preventDefault()}
            >
              {o}
            </li>
          ))}
          {shown.length === 0 && (
            <li
              className="none"
              aria-disabled="true"
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => e.preventDefault()}
            >
              {empty}
            </li>
          )}
        </ul>
      )}
    </span>
  );
}
