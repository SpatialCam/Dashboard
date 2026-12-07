import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { profileApi } from '../api/endpoints';
import type { Profile, ProfileUnknown, SnapshotCrop } from '../api/types';
import { AvatarCropEditor } from '../components/AvatarCropEditor';
import { CandidateScene } from '../components/CandidateScene';
import { Dialog } from '../components/Dialog';
import { SignedImage } from '../components/SignedImage';
import { useToast } from '../components/Toasts';
import { FormMessage, Spinner } from '../components/ui';
import { isStatus } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import {
  canDetach,
  canEditCrop,
  CROP_PINS_NOTE,
  cropDoneMessage,
  DETACH_NO_PHOTO_NOTE,
  LAST_PHOTO_NOTE,
  photoDoneMessage,
  photoFailure,
  pinAction,
  type PhotoMutation,
} from '../lib/profilePhotos';
import { useResource } from '../lib/useResource';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useStreamRefresh } from '../realtime/StreamContext';
import { mutationFailure, RefreshError, SIGNED_URL_REFRESH_MS } from './common';

/*
 * 등록된 사람 상세의 "합쳐진 사진" (R2, 사용자 요청 12-04 — 서버 R2 묶음으로 계약 확정, lib/profilePhotos.ts).
 * 이 사람에 합쳐진 후보 사진을 작은 격자로 보여 주고(대표 사진 표시), 누르면 크게 보기 + [대표 사진으로] [이 사람에서 빼기].
 * 빼기는 확인 단계를 거친다(같은 대화상자 안에서 — 대화상자를 겹쳐 열지 않는다).
 * 대표 사진에는 [보일 부분 바꾸기] — 원형 아바타에 보일 부분 고르기 단계(같은 대화상자 안, 사용자 결정 c 12-04).
 * 옛 서버(경로 없음 → 404)에서는 이 칸 전체를 숨긴다. 사람 자체가 없어진 404 는 이벤트 목록 쪽이 "찾을 수 없음" 으로 처리한다.
 */

interface Props {
  profile: Profile;
  /** 바꾼 뒤 상세 화면이 사람 목록(머리말 사진)·이벤트 목록을 다시 받게 */
  onChanged: () => void;
}

export function ProfilePhotos({ profile, onChanged }: Props) {
  const toast = useToast();
  const profileId = profile.profileId;
  const load = useCallback(
    async (signal: AbortSignal): Promise<ProfileUnknown[] | null> => {
      try {
        return await profileApi.unknowns(profileId, signal);
      } catch (err) {
        if (isStatus(err, 404)) return null;
        throw err;
      }
    },
    [profileId],
  );
  const photos = useResource(load);
  const [open, setOpen] = useState<ProfileUnknown | null>(null);
  /** 방금 뺀 사진 — 다음 목록이 올 때까지 바로 숨긴다(낙관적 제거). 새 목록이 오면 비운다 */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const data = photos.state.status === 'ready' ? photos.state.data : undefined;

  // 빼기·대표 변경(profile.changed — kind detached·snapshot 포함, kind 는 보지 않는다), 사진 저장(unknown.updated),
  // 연결될 때마다, 서명 링크 만료 전 주기적으로 다시 받는다. 이벤트 삭제(event.deleted)도: 합쳐진 감지의 카드를 지우면
  // 그 얼굴 사진이 지워져 이 목록에 사진 없는 항목(snapshotUrl null)으로 남는다 — 어느 id 인지 가리지 않고 다시 받는다.
  useStreamRefresh(['profile.changed', 'unknown.updated', 'event.deleted'], () => void photos.reload(), {
    intervalMs: SIGNED_URL_REFRESH_MS,
  });

  // 빼기 성공 뒤의 재조회는 그 전 요청을 취소하므로(useResource), 새로 온 목록은 빼기 이후의 서버 상태다
  useEffect(() => {
    setHidden((prev) => (prev.size === 0 ? prev : new Set()));
  }, [data]);

  // 대화상자가 열린 채 이 칸이 사라지면(사람 삭제·사진이 모두 빠짐 — 다른 기기) 말없이 사라지지 않게 닫고 알린다 (검토 S1)
  const vanished = data === null || (data !== undefined && data.length === 0);
  useEffect(() => {
    if (vanished && open) {
      setOpen(null);
      toast.push('이 사람의 사진이 다른 곳에서 바뀌어 창을 닫았습니다.', 'error');
    }
  }, [vanished, open, toast]);

  if (photos.state.status === 'loading') return <Spinner label="합쳐진 사진 불러오는 중" />;
  if (photos.state.status === 'error') {
    return (
      <section className="pphotos" aria-labelledby={headingId}>
        <h2 id={headingId} className="pphotos__title">
          합쳐진 사진
        </h2>
        <RefreshError message={photos.state.message} onRetry={() => void photos.reload()} />
      </section>
    );
  }
  const all = photos.state.data;
  if (all === null) return null;
  const list = hidden.size === 0 ? all : all.filter((u) => !hidden.has(u.eventId));
  if (list.length === 0) return null;

  /** 닫은 뒤 포커스: 그 사진 버튼(남아 있으면), 아니면 칸 제목 */
  function close(focusPhoto: boolean) {
    const id = open?.eventId;
    setOpen(null);
    window.setTimeout(() => {
      const target = focusPhoto && id ? buttons.current.get(id) : undefined;
      (target ?? headingRef.current)?.focus();
    }, 0);
  }

  function changed() {
    void photos.reload();
    onChanged();
  }

  // 열려 있는 동안 목록이 다시 오면 최신 값(대표 표시 등)으로 — 사라졌으면 열 때 값 그대로(동작은 서버가 404 로 알려 준다)
  const current = open ? (list.find((u) => u.eventId === open.eventId) ?? open) : null;

  return (
    <section className="pphotos" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className="pphotos__title">
        합쳐진 사진 <span className="pphotos__count">{list.length}장</span>
      </h2>
      <p className="pphotos__hint muted">
        사진을 누르면 크게 보고, 대표 사진으로 정하거나 다른 사람이 섞였으면 이 사람에서 뺄 수 있습니다.
      </p>
      <RefreshError message={photos.state.refreshError} onRetry={() => void photos.reload()} />
      <ul className="pphotos__grid">
        {list.map((u) => (
          <li key={u.eventId}>
            <button
              type="button"
              ref={(el) => {
                if (el) buttons.current.set(u.eventId, el);
                else buttons.current.delete(u.eventId);
              }}
              className={u.representative ? 'pphotos__item pphotos__item--rep' : 'pphotos__item'}
              aria-haspopup="dialog"
              onClick={() => setOpen(u)}
            >
              <SignedImage
                url={u.snapshotUrl}
                alt={`${formatDateTime(u.detectedAt)} 사진${u.representative ? ' (대표 사진)' : ''}`}
                className="pphotos__img"
                onExpired={photos.reloadSoon}
              />
              {u.representative ? (
                <span className="pphotos__badge" aria-hidden="true">
                  대표
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {current ? (
        <PhotoManageDialog
          profile={profile}
          photo={current}
          count={list.length}
          onExpired={photos.reloadSoon}
          onClose={() => close(true)}
          onDone={(action, note) => {
            toast.push(note?.message ?? photoDoneMessage(action, current), note?.tone ?? 'success');
            if (action === 'detach') {
              const id = current.eventId;
              setHidden((prev) => new Set(prev).add(id));
            }
            close(action !== 'detach');
            changed();
          }}
          onStale={(message) => {
            toast.push(message, 'error');
            close(false);
            changed();
          }}
          onConflict={changed}
        />
      ) : null}
    </section>
  );
}

interface DialogProps {
  profile: Profile;
  photo: ProfileUnknown;
  count: number;
  onExpired: () => void;
  onClose: () => void;
  /** note = 기본 성공 문구 대신 보일 토스트 (영역 저장 — 서버가 영역을 모르는 경우 등) */
  onDone: (action: PhotoMutation, note?: { message: string; tone: 'success' | 'error' }) => void;
  /** 이미 바뀌어 할 수 없음 — 닫고 알림 */
  onStale: (message: string) => void;
  /** 대화상자 안 문구로 알린 실패 — 목록만 다시 */
  onConflict: () => void;
}

interface Frozen {
  photo: ProfileUnknown;
  count: number;
  pinned: boolean | undefined;
}

function PhotoManageDialog({ profile, photo: livePhoto, count: liveCount, onExpired, onClose, onDone, onStale, onConflict }: DialogProps) {
  const [step, setStep] = useState<'view' | 'confirm' | 'crop'>('view');
  const [error, setError] = useState<string | null>(null);
  /**
   * 요청 중에는 누른 순간의 사진·개수·대표 지정 여부로 그린다 — 자기 요청의 SSE 재조회가 응답보다 먼저 오면
   * 대표 표시·"마지막 사진" 안내가 잠깐 틀리게 번쩍이므로 (검토 S2). 실패하면 풀어 최신 값으로.
   */
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  /** 확인·영역 단계에서 돌아오면 그 단계를 연 버튼("이 사람에서 빼기"·"보일 부분 바꾸기")으로 포커스를 돌려준다 */
  const [refocus, setRefocus] = useState<'detach' | 'crop' | null>(null);
  const detachRef = useRef<HTMLButtonElement>(null);
  const cropRef = useRef<HTMLButtonElement>(null);
  const { busy, run } = useSingleFlight();
  const lastNoteId = useId();
  const photo = frozen?.photo ?? livePhoto;
  const count = frozen?.count ?? liveCount;
  const pinned = frozen ? frozen.pinned : profile.snapshotPinned;
  const detachable = canDetach(count);
  const pin = pinAction(photo, pinned);

  useEffect(() => {
    if (step === 'view' && refocus) {
      setRefocus(null);
      (refocus === 'crop' ? cropRef : detachRef).current?.focus();
    }
  }, [step, refocus]);

  function backToView(from: 'detach' | 'crop' = 'detach') {
    setStep('view');
    setRefocus(from);
  }

  function mutate(action: PhotoMutation, call: () => Promise<unknown>, note?: (result: unknown) => { message: string; tone: 'success' | 'error' }) {
    setError(null);
    const at: Frozen = { photo, count, pinned };
    void run(async () => {
      setFrozen(at);
      try {
        const result = await call();
        onDone(action, note?.(result));
      } catch (err) {
        setFrozen(null);
        const rule = err instanceof ApiError ? photoFailure(action, err.status, at.count, err.type) : null;
        if (rule) {
          if (rule.close) onStale(rule.message);
          else {
            setError(rule.message);
            if (action === 'detach') backToView('detach');
            onConflict();
          }
          return;
        }
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

  if (step === 'confirm') {
    return (
      <Dialog title={`이 사진을 ‘${profile.name}’에서 뺄까요?`} onClose={() => backToView('detach')} busy={busy}>
        {photo.snapshotUrl ? (
          <p className="dialog__text">
            이 사진은 <strong>‘후보’ 탭으로 돌아갑니다.</strong> 엣지 카메라의 인식 정보도 남은 사진으로 다시 만들어집니다.
          </p>
        ) : (
          <p className="dialog__text">{DETACH_NO_PHOTO_NOTE} 엣지 카메라의 인식 정보도 남은 사진으로 다시 만들어집니다.</p>
        )}
        {photo.representative ? (
          <p className="dialog__text">지금 대표 사진입니다. 빼면 대표 사진이 다른 사진으로 바뀝니다.</p>
        ) : null}
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={() => backToView('detach')} disabled={busy} autoFocus>
            취소
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => mutate('detach', () => profileApi.detach(profile.profileId, photo.eventId))}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? '빼는 중…' : '빼기'}
          </button>
        </div>
      </Dialog>
    );
  }

  if (step === 'crop') {
    const saveCrop = (crop: SnapshotCrop | null) =>
      mutate(
        'crop',
        () => profileApi.pinSnapshot(profile.profileId, photo.eventId, crop),
        (result) => cropDoneMessage(result as Profile, crop),
      );
    return (
      <Dialog title="원 안에 보일 부분 고르기" onClose={() => backToView('crop')} busy={busy} wide>
        {!pinned ? <p className="dialog__text pphotos__note">{CROP_PINS_NOTE}</p> : null}
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <AvatarCropEditor
          url={photo.snapshotUrl}
          initial={profile.snapshotCrop}
          alt={`${profile.name} 사진`}
          busy={busy}
          onExpired={onExpired}
          onSave={saveCrop}
          onCancel={() => backToView('crop')}
        />
      </Dialog>
    );
  }

  return (
    <Dialog title={`${profile.name}의 사진`} onClose={onClose} busy={busy} wide>
      {/* 사람 사진 + 장면 전체(후보 화면과 같은 칸 — 서버 /api/unknowns/{eventId}/frame 은 묶인 후보에도 쓸 수 있다, 12-04).
          장면이 없으면(404·링크 없음) 그 칸이 스스로 숨는다. 섞인 사람인지 판단할 때 주변 장면이 도움이 된다. */}
      <div className="photo-pair">
        <figure className="photo-view">
          <SignedImage url={photo.snapshotUrl} alt={`${profile.name} 사진`} className="photo-view__img" onExpired={onExpired} />
          <figcaption className="photo-view__caption muted">
            감지 {formatDateTime(photo.detectedAt)}
            {photo.representative ? ' · 대표 사진' : ''}
          </figcaption>
        </figure>
        <CandidateScene key={photo.eventId} eventId={photo.eventId} />
      </div>
      {pin.kind === 'note' ? <p className="dialog__text pphotos__note">{pin.note}</p> : null}
      {!detachable ? (
        <p id={lastNoteId} className="dialog__text pphotos__note">
          {LAST_PHOTO_NOTE}
        </p>
      ) : null}
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <div className="dialog__actions pphotos__actions">
        <button
          ref={detachRef}
          type="button"
          className="btn btn--danger-ghost"
          onClick={() => {
            setError(null);
            setStep('confirm');
          }}
          disabled={busy || !detachable}
          aria-describedby={!detachable ? lastNoteId : undefined}
        >
          이 사람에서 빼기
        </button>
        {pin.kind === 'pin' ? (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => mutate('pin', () => profileApi.pinSnapshot(profile.profileId, photo.eventId))}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            대표 사진으로
          </button>
        ) : pin.kind === 'unpin' ? (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => mutate('unpin', () => profileApi.unpinSnapshot(profile.profileId))}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            자동 선택으로 되돌리기
          </button>
        ) : null}
        {canEditCrop(photo) ? (
          <button
            ref={cropRef}
            type="button"
            className="btn btn--secondary"
            onClick={() => {
              setError(null);
              setStep('crop');
            }}
            disabled={busy}
          >
            보일 부분 바꾸기
          </button>
        ) : null}
        <button type="button" className="btn btn--primary" onClick={onClose} disabled={busy} autoFocus>
          닫기
        </button>
      </div>
    </Dialog>
  );
}
