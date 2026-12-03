import { useEffect, useId, useRef, type ReactNode } from 'react';

interface Props {
  title: string;
  /** 닫기 요청 (Esc, 바깥 클릭, 취소). busy 중에는 무시한다. */
  onClose: () => void;
  busy?: boolean;
  /** 넓은 대화상자 (사진 크게 보기) */
  wide?: boolean;
  children: ReactNode;
}

/**
 * 모달 대화상자. 브라우저 기본 <dialog> + showModal() — 포커스 가두기·Esc·배경 비활성화를 브라우저가 맡는다.
 * 열 때 마운트하고 닫을 때 언마운트하는 방식으로 쓴다: `{open && <Dialog …/>}`.
 */
export function Dialog({ title, onClose, busy = false, wide = false, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  function requestClose() {
    if (!busyRef.current) onCloseRef.current();
  }

  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog--wide' : 'dialog'}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        // 내용 바깥(배경)을 누르면 닫기
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="dialog__body">
        <h2 id={titleId} className="dialog__title">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}
