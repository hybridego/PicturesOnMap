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
    const { offsetWidth: width, offsetHeight: height } = menuRef.current;
    const pad = 8;
    let nextLeft = x;
    let nextTop = y;

    if (x + width > window.innerWidth - pad) {
      nextLeft = Math.max(pad, window.innerWidth - width - pad);
    }
    if (y + height > window.innerHeight - pad) {
      nextTop = Math.max(pad, y - height);
    }

    setCoords({ left: Math.max(pad, nextLeft), top: Math.max(pad, nextTop) });
    const previous = document.activeElement;
    const menu = menuRef.current;
    menu.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      if (
        previous instanceof HTMLElement &&
        menu.contains(document.activeElement)
      ) {
        previous.focus({ preventScroll: true });
      }
    };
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
      className="pom-pop-in fixed z-50 min-w-[200px] overflow-hidden rounded-[4px] border border-[#141414] bg-[var(--pom-surface-glass-strong)] py-1 text-xs text-[var(--pom-ink)] shadow-[var(--pom-shadow-lg)] ring-1 ring-inset ring-white/10"
      style={{ left: coords.left, top: coords.top }}
      role="menu"
      aria-label="사진 메뉴"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Tab") {
          onClose();
          return;
        }
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const index = buttons.findIndex((button) => button === e.target);
        const next = {
          ArrowDown: (index + 1) % buttons.length,
          ArrowUp: (index + buttons.length - 1) % buttons.length,
          Home: 0,
          End: buttons.length - 1,
        }[e.key];
        if (next !== undefined) {
          e.preventDefault();
          buttons[next]?.focus();
        }
      }}
    >
      {items.map((item, idx) => (
        <div key={idx} className="px-1">
          {item.dividerBefore && (
            <div className="mx-1.5 my-1 border-t border-[var(--pom-line)]" />
          )}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              item.onClick();
              onClose();
            }}
            className={`group flex w-full items-center justify-between rounded-[2px] px-2.5 py-1.5 text-left text-[12px] font-medium transition focus-visible:outline-none ${
              item.danger
                ? "text-[var(--pom-danger-ink)] hover:bg-[var(--pom-danger)] hover:text-white focus-visible:bg-[var(--pom-danger)] focus-visible:text-white"
                : "text-[var(--pom-ink)] hover:bg-[var(--pom-primary)] hover:text-white focus-visible:bg-[var(--pom-primary)] focus-visible:text-white"
            }`}
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="ml-4 text-[11px] font-normal tracking-[0.02em] text-[var(--pom-subtle)] group-hover:text-white/85 group-focus-visible:text-white/85">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
