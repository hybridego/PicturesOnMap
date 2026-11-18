import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type ContextMenuItem = {
  label: string;
  shortcut?: string;
  danger?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
};

type Props = {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
};

export function ContextMenu({ x, y, items, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ left: x, top: y });

  // Reposition to stay within viewport bounds
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    let nextLeft = x;
    let nextTop = y;

    if (x + rect.width > window.innerWidth - pad) {
      nextLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (y + rect.height > window.innerHeight - pad) {
      nextTop = Math.max(pad, y - rect.height);
    }

    setCoords({ left: nextLeft, top: nextTop });
  }, [x, y]);

  // Close on outside click, Esc, or scroll
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onScroll = () => {
      onClose();
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true); // capture: runs before App's global Esc handler
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("wheel", onScroll, { passive: true });

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("wheel", onScroll);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="pom-fade-up fixed z-50 min-w-[190px] overflow-hidden rounded-2xl border border-[var(--pom-line)] bg-white/95 py-1 text-xs shadow-[var(--pom-shadow)] backdrop-blur-md"
      style={{ left: coords.left, top: coords.top }}
      role="menu"
    >
      {items.map((item, idx) => (
        <div key={idx}>
          {item.dividerBefore && (
            <div className="my-1 border-t border-[var(--pom-line)]" />
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              item.onClick();
              onClose();
            }}
            className={`flex w-full items-center justify-between px-3 py-1.5 text-left font-medium transition ${
              item.danger
                ? "text-[var(--pom-danger)] hover:bg-red-50 hover:text-red-700"
                : "text-[var(--pom-ink)] hover:bg-[var(--pom-accent-soft)] hover:text-[var(--pom-accent-strong)]"
            }`}
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="ml-3 font-mono text-[10px] text-[var(--pom-muted)]">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
