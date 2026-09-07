"use client";

import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ChoiceOption = { value: string; label: string; group?: string };

export function ChoiceSelect({ name, value, options, placeholder, icon, disabled, size = "field", onChange }: {
  name?: string; value: string; options: ChoiceOption[]; placeholder?: string;
  icon?: ReactNode; disabled?: boolean; size?: "field" | "filter";
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<Record<string, number>>({});
  const id = useId();
  const selected = options.find((option) => option.value === value);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const up = below < 200 && above > below;
    const width = Math.min(rect.width, window.innerWidth - 16);
    setMenuStyle({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width,
      ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      maxHeight: Math.min(320, Math.max(48, up ? above : below)) });
    const selectedOption = menuRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?? menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]');
    selectedOption?.focus({ preventScroll: true });
    selectedOption?.scrollIntoView({ block: "nearest" });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function pointer(event: PointerEvent) {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    }
    function scroll(event: Event) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function resize() { setOpen(false); }
    document.addEventListener("pointerdown", pointer);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [open]);

  function close() { setOpen(false); triggerRef.current?.focus(); }
  return <div className={`choice-select ${size} ${open ? "open" : ""}`}>
    {name && <input type="hidden" name={name} value={value} />}
    <button type="button" ref={triggerRef} id={`${id}-trigger`} className="choice-select-trigger" aria-haspopup="listbox" aria-controls={open ? id : undefined} aria-expanded={open} disabled={disabled}
      onClick={() => setOpen(!open)} onKeyDown={(event) => {
        if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); setOpen(true); }
        if (event.key === "Escape" && open) { event.stopPropagation(); close(); }
      }}>{icon}<span className={selected ? "" : "placeholder"}>{selected?.label ?? placeholder ?? "请选择"}</span><ChevronDown size={size === "filter" ? 14 : 15} /></button>
    {open && !disabled && createPortal(<div ref={menuRef} id={id} className="choice-select-menu" role="listbox" aria-labelledby={`${id}-trigger`} style={menuStyle} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      const nodes = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
      const current = nodes.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key === "Tab") { close(); return; }
      let next = current;
      if (event.key === "ArrowDown") next = Math.min(nodes.length - 1, current + 1);
      else if (event.key === "ArrowUp") next = Math.max(0, current - 1);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = nodes.length - 1;
      else if (event.key.length === 1 && event.key !== " ") next = options.findIndex((option) => option.label.toLowerCase().startsWith(event.key.toLowerCase()));
      else return;
      event.preventDefault(); nodes[next]?.focus();
    }}>
      {options.map((option, index) => <div key={option.value}>
        {option.group && option.group !== options[index - 1]?.group && <div className="choice-select-group">{option.group}</div>}
        <button type="button" role="option" tabIndex={-1} aria-selected={option.value === value} className={option.value === value ? "selected" : ""} onClick={() => { onChange(option.value); close(); }}>{option.label}</button>
      </div>)}
      {!options.length && <div className="choice-select-empty">暂无可选项</div>}
    </div>, document.body)}
  </div>;
}
