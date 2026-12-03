import { useEffect, useId, useRef, useState, type FocusEvent } from 'react';

interface Props {
  username: string;
  /** "비밀번호 변경" 의 주소 (`#/account/password`) */
  passwordHref: string;
  onLogout: () => void;
  loggingOut: boolean;
}

/**
 * 헤더의 아이디 메뉴 — disclosure 패턴(버튼 + 펼쳐지는 목록, 12-03 사용자 결정). role=menu 를 쓰지 않는다: 메뉴 역할은
 * 화살표 키 이동 전체를 약속하는데, 항목이 둘뿐이라 Tab 이동이 더 단순하고 스크린리더에서도 덜 깨진다.
 * 닫기: Esc(버튼으로 포커스 복귀) · 바깥 누르기 · 포커스가 메뉴 밖으로 나감 · 항목 선택.
 */
export function AccountMenu({ username, passwordHref, onLogout, loggingOut }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  /**
   * 포커스가 메뉴 밖으로 나가면 닫는다(키보드 Tab). relatedTarget 이 null 일 때는 바로 닫지 않는다 — Safari 는 마우스로 누른
   * 버튼·링크에 포커스를 주지 않아, 키보드로 연 뒤 항목을 마우스로 누르면 blur(relatedTarget null)가 click 보다 먼저 와서 목록이
   * 사라지고 click 이 빗나간다(reviewer N-2). 그때는 다음 tick 의 activeElement 로 판단한다: 메뉴 밖의 실제 요소로 갔을 때만
   * 닫고, body(포커스 없음)면 그대로 둔다 — 바깥 누르기는 pointerdown 이 따로 닫는다.
   */
  function onBlur(e: FocusEvent<HTMLDivElement>) {
    const inside = (node: unknown) => node instanceof Node && rootRef.current?.contains(node) === true;
    if (e.relatedTarget instanceof Node) {
      if (!inside(e.relatedTarget)) setOpen(false);
      return;
    }
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && !inside(active)) setOpen(false);
    }, 0);
  }

  return (
    <div className="account-menu" ref={rootRef} onBlur={onBlur}>
      <button
        ref={buttonRef}
        type="button"
        className="account-menu__button"
        aria-expanded={open}
        aria-controls={listId}
        title={username}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="account-menu__name">{username}</span>
        <svg className="account-menu__caret" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
        <span className="visually-hidden">계정 메뉴</span>
      </button>
      <ul id={listId} className="account-menu__list" hidden={!open}>
        <li>
          <a className="account-menu__item" href={passwordHref} onClick={() => setOpen(false)}>
            비밀번호 변경
          </a>
        </li>
        <li>
          <button
            type="button"
            className="account-menu__item"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            disabled={loggingOut}
            aria-busy={loggingOut || undefined}
          >
            {loggingOut ? '로그아웃 중…' : '로그아웃'}
          </button>
        </li>
      </ul>
    </div>
  );
}
