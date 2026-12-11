import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type MenuItem = {
  label: string;
  run: () => void;
  children?: MenuItem[][];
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
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) close();
    };
    window.addEventListener('pointerdown', dismiss, true);
    return () => window.removeEventListener('pointerdown', dismiss, true);
  }, [menu]);
  if (!menu) return null;
  return <div ref={container} style={{ display: 'contents' }}>
    <MenuLevel key={menu.title + ':' + menu.x + ':' + menu.y} title={menu.title} groups={menu.groups}
      x={menu.x} y={menu.y} close={close} focus />
  </div>;
}

function MenuLevel({ title, groups, x, y, close, back, focus = false }: {
  title: string; groups: MenuItem[][]; x: number; y: number; close: () => void;
  back?: () => void; focus?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [child, setChild] = useState<{ item: MenuItem; anchor: HTMLButtonElement; focus: boolean }>();
  useLayoutEffect(() => {
    const el = panel.current!;
    const left = back && x + el.offsetWidth > window.innerWidth ? x - el.offsetWidth - (el.previousElementSibling?.getBoundingClientRect().width ?? 0) : x;
    el.style.left = Math.max(0, Math.min(left, window.innerWidth - el.offsetWidth)) + 'px';
    el.style.top = Math.max(0, Math.min(y, window.innerHeight - el.offsetHeight)) + 'px';
    if (focus) (el.querySelector<HTMLButtonElement>('button:enabled') ?? el).focus();
  }, [x, y, focus]);
  function open(item: MenuItem, anchor: HTMLButtonElement, keyboard = false) {
    if (item.children && !item.disabled) setChild({ item, anchor, focus: keyboard });
    else setChild(undefined);
  }
  const filtered = groups.filter(group => group.length);
  const bounds = child?.anchor.getBoundingClientRect();
  return <>
    <div className="action-menu" ref={panel} role="menu" aria-label={title} tabIndex={-1}
      onScroll={() => setChild(undefined)}
      onKeyDown={event => {
        if (event.key === 'Tab' || event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          if (back && event.key === 'Escape') back(); else close();
          return;
        }
        if (event.key === 'ArrowLeft' && back) {
          event.preventDefault(); event.stopPropagation(); back(); return;
        }
        const buttons = Array.from(panel.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (target !== undefined) {
          event.preventDefault(); event.stopPropagation(); setChild(undefined);
          buttons[(target + buttons.length) % buttons.length].focus();
        }
      }}>
      <div className="menu-title">{title}</div>
      {filtered.map((group, index) => <React.Fragment key={index}>
        {index > 0 && <div className="menu-separator" role="separator" />}
        <div role="group" aria-label={group[0].heading}>
          {group[0].heading && <div className="menu-heading">{group[0].heading}</div>}
          {group.map(item => <button key={item.label}
            role={item.checked === undefined ? 'menuitem' : item.checkRole ?? 'menuitemradio'}
            aria-checked={item.checked} disabled={item.disabled}
            aria-haspopup={item.children ? 'menu' : undefined}
            aria-expanded={item.children ? child?.item === item : undefined}
            title={item.disabled ? item.disabledReason : undefined}
            onMouseEnter={event => open(item, event.currentTarget)}
            onKeyDown={event => {
              if (event.key === 'ArrowRight' && item.children) {
                event.preventDefault(); event.stopPropagation(); open(item, event.currentTarget, true);
              }
            }}
            onClick={event => {
              if (item.children) open(item, event.currentTarget, true);
              else { close(); item.run(); }
            }}>
            {item.checked !== undefined && <span className="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}
            {item.label}
            {item.children && <span className="menu-arrow" aria-hidden="true">›</span>}
          </button>)}
        </div>
      </React.Fragment>)}
    </div>
    {child && bounds && <MenuLevel key={child.item.label} title={child.item.label} groups={child.item.children!}
      x={bounds.right} y={bounds.top} focus={child.focus} close={close}
      back={() => { child.anchor.focus(); setChild(undefined); }} />}
  </>;
}
