import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export type MenuItem = { label: string; icon?: ReactNode; hint?: string; onSelect: () => void; danger?: boolean } | 'divider';

/**
 * A small accessible dropdown: labelled items (so nothing is an unexplained icon on touch screens),
 * arrow-key navigation, Esc / outside click to close, focus returned to the button.
 */
export function Menu({
  label,
  icon,
  items,
  className = '',
  showLabel = true,
}: {
  label: string;
  icon: ReactNode;
  items: MenuItem[];
  className?: string;
  showLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
    const onDown = (ev: PointerEvent) => {
      if (!root.current?.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  const onKey = (ev: React.KeyboardEvent) => {
    const list = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (ev.key === 'Escape') {
      ev.stopPropagation(); // don't also close the panel behind the menu
      close();
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const next = (i + (ev.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      list[next]?.focus();
    } else if (ev.key === 'Tab') close(false);
  };

  return (
    <div className={`menu ${className}`} ref={root} onKeyDown={onKey}>
      <button
        ref={button}
        className={`btn sm ${open ? 'on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        {icon}
        {showLabel && <span className="menu-label">{label}</span>}
        <ChevronDown size={13} className="chev" />
      </button>
      {open && (
        <div className="menu-pop" role="menu" id={id} aria-label={label}>
          {items.map((it, k) =>
            it === 'divider' ? (
              <div key={k} className="menu-sep" role="separator" />
            ) : (
              <button
                key={it.label}
                role="menuitem"
                className={`menu-item ${it.danger ? 'danger' : ''}`}
                onClick={() => {
                  close();
                  it.onSelect();
                }}
              >
                <span className="menu-icon">{it.icon}</span>
                <span className="grow">
                  {it.label}
                  {it.hint && <small>{it.hint}</small>}
                </span>
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
