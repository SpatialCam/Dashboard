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

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!(e.relatedTarget instanceof Node) || !rootRef.current?.contains(e.relatedTarget)) setOpen(false);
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
