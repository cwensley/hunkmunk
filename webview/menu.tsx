import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type MenuItem = {
  label: string;
  run: () => void;
  disabled?: boolean;
  disabledReason?: string;
  heading?: string;
  checked?: boolean;
  checkRole?: 'menuitemradio' | 'menuitemcheckbox';
};
type Menu = { x: number; y: number; title: string; groups: MenuItem[][]; anchor: HTMLElement };
export function useMenu() {
  const [menu, set] = useState<Menu | null>(null);
  const close = () => {
    menu?.anchor.focus({ preventScroll: true });
    set(null);
  };
  function show(anchor: HTMLElement, title: string, groups: MenuItem[][], point?: { x: number; y: number }) {
    const bounds = anchor.getBoundingClientRect();
    set({ anchor, title, groups: groups.filter(group => group.length), ...(point ?? { x: bounds.left, y: bounds.bottom }) });
  }
  function bindings(title: string, groups: MenuItem[][] | (() => MenuItem[][])) {
    const resolve = () => typeof groups === 'function' ? groups() : groups;
    return {
      onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        show(event.currentTarget, title, resolve(), { x: event.clientX, y: event.clientY });
      },
      onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
        if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
          event.preventDefault();
          event.stopPropagation();
          show(event.currentTarget, title, resolve());
        }
      },
    };
  }
  return { menu, show, bindings, close };
}
export type Menus = ReturnType<typeof useMenu>;

export function ActionMenu({ control }: { control: Menus }) {
  const { menu, close } = control;
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    el.style.left = Math.max(0, Math.min(menu.x, window.innerWidth - el.offsetWidth)) + 'px';
    el.style.top = Math.max(0, Math.min(menu.y, window.innerHeight - el.offsetHeight)) + 'px';
    (el.querySelector<HTMLButtonElement>('button:enabled') ?? el).focus();
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', dismiss, true);
    return () => window.removeEventListener('pointerdown', dismiss, true);
  }, [menu]);
  if (!menu) return null;
  return (
    <div
      className="action-menu"
      ref={menuRef}
      role="menu"
      aria-label={menu.title}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Tab' || event.key === 'Escape') {
          event.preventDefault();
          close();
          return;
        }
        const buttons = Array.from(menuRef.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[
          event.key
        ];
        if (target !== undefined) {
          event.preventDefault();
          buttons[(target + buttons.length) % buttons.length].focus();
        }
      }}
    >
      <div className="menu-title">{menu.title}</div>
      {menu.groups.map((group, index) => (
        <React.Fragment key={index}>
          {index > 0 && <div className="menu-separator" role="separator" />}
          <div role="group" aria-label={group[0].heading}>
            {group[0].heading && <div className="menu-heading">{group[0].heading}</div>}
            {group.map(item => (
              <button
                key={item.label}
                role={item.checked === undefined ? 'menuitem' : item.checkRole ?? 'menuitemradio'}
                aria-checked={item.checked}
                disabled={item.disabled}
                title={item.disabled ? item.disabledReason : undefined}
                onClick={() => {
                  close();
                  item.run();
                }}
              >
                {item.checked !== undefined && <span className="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}
                {item.label}
              </button>
            ))}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}
