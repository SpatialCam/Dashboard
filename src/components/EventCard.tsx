import { useEffect, useRef, useState } from 'react';
import { eventApi } from '../api/endpoints';
import type { Clip, FeedEvent } from '../api/types';
import {
  cardMedia,
  cardThumb,
  companionsLine,
  eventTypeLabel,
  formatDwell,
  isLeaving,
  isPhotoOnly,
  isTaggable,
  leavingDwell,
  loiteringLabel,
  stayStartLabel,
  stayStartOf,
  subjectLabel,
} from '../lib/eventKinds';
import { isDeletable } from '../lib/eventDelete';
import { Dialog } from './Dialog';
import { SignedImage } from './SignedImage';
import { ApiError } from '../api/client';
import { viaFailure, viaStart, type ViaState } from '../lib/arrivedVia';
import { validRecording } from '../lib/recording';
import { RecordingPlayer } from './RecordingPlayer';
import { errorMessage } from '../lib/errors';
import { formatDateTime, formatShortDateTime } from '../lib/format';
import {
  DETECT_WORDS,
  eventSeekTarget,
  LEAVE_WORDS,
  playbackNote,
  playbackStart,
  shouldRetrySeek,
  type MomentWords,
} from '../lib/playback';
import { useSignedSrc } from '../lib/useSignedSrc';

/*
 * 이벤트 카드 1장 (피드·사람별 목록·검색 공용, 그리드 카드 — 사용자 요청 D2, 12-04).
 * 카드 = 썸네일(16:9) · 종류와 주체(사람 이름·동물 종류) · 설명 2줄(말줄임) · "함께:" 1줄 · 시각과 카메라. 카드 전체가 버튼 하나다.
 * 12-04 저녁 사용자 결정: 한때 가로형 행(308ec5f)으로 줄였다가 이 그리드로 되돌림. 카드 높이가 내용에 따라 늘지 않게
 * 글자 줄은 모두 말줄임으로 묶는다 — 전문은 대화상자에.
 * 누르면 대화상자로 영상(감지 시점부터 재생) — 처음 보는 사람은 사진 —, "함께: …"(설명 문장이 동반 대상을 담으면 생략),
 * 설명 전문, 고칠 수 있는 종류는 "설명 고치기". 그리드에서는 제자리 펼침이 행 높이를 흔들어서 대화상자로 바꿨다.
 * 서버 데이터는 텍스트로만 렌더하고, 영상·포스터·사진 주소는 useSignedSrc(http·https 만, 만료 시 onExpired 1회)를 거친다.
 */

interface TypeInfo {
  label: string;
  tone: 'alert' | 'person' | 'normal';
  icon: string;
}

const ICON_ALERT = 'M12 8v5m0 3h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z';
const ICON_PERSON = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0';
const ICON_CLOCK = 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';
const ICON_MOVE = 'M5 12h14m-6-6 6 6-6 6';
/** 자리 떠남: 문 밖으로 나가는 화살표 */
const ICON_LEAVE = 'M14 5h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4M3 12h11m-4-4 4 4-4 4';
const ICON_OTHER = 'M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';

/**
 * 서버 type 이름 → 화면 문구. 종류 이름은 lib/eventKinds.ts eventTypeLabel 한 곳(검색 조건 줄과 같은 이름).
 * 모르는 종류(UNRECOGNIZED 등)도 "기타 이벤트" 로 보여 준다.
 */
function typeInfo(e: FeedEvent): TypeInfo {
  const other = `기타 이벤트 (${e.typeCode})`;
  const label = eventTypeLabel(e.type) ?? other;
  switch (e.type) {
    case 'FALL':
      return { label, tone: 'alert', icon: ICON_ALERT };
    case 'UNKNOWN_DETECTED':
      return { label, tone: 'person', icon: ICON_PERSON };
    case 'LOITERING':
      // 체류 끝은 "자리 떠남" (서버 phase, 12-04), 시작이 접혔으면 "오래 머물다 자리 떠남" (서버 1529794, 12-07).
      // 옛 서버(phase 없음)는 시작·끝 모두 "오래 머무름" — 문구는 lib/eventKinds.ts loiteringLabel
      return { label: loiteringLabel(e) ?? label, tone: 'normal', icon: isLeaving(e) ? ICON_LEAVE : ICON_CLOCK };
    case 'TRANSIT':
      return { label, tone: 'normal', icon: ICON_MOVE };
    default:
      return { label: other, tone: 'normal', icon: ICON_OTHER };
  }
}

interface EventCardProps {
  event: FeedEvent;
  highlight: boolean;
  /** 대화상자가 열려 있는가 (목록당 하나 — 화면이 openId 로 관리) */
  open: boolean;
  /** 열기·닫기 */
  onToggle: () => void;
  onExpired: () => void;
  /**
   * 클립이 아직 없을 때의 안내. 기본은 피드 문구(클립 도착 신호로 목록이 다시 받아져 자동으로 나타남).
   * 신호로 다시 받지 않는 화면(검색)은 사용자가 할 일을 알려 주는 문구를 넘긴다.
   */
  clipPendingNote?: string;
  /** 대화상자의 "설명 고치기" (고칠 수 있는 종류 — isTaggable — 에만 보인다). 없으면 버튼을 숨긴다. */
  onEditDescription?: () => void;
  /** 대화상자의 "삭제" (지울 수 있는 종류 — isDeletable — 에만 보인다). 없으면 버튼을 숨긴다. 확인 창은 화면이 연다. */
  onDelete?: () => void;
}

const CLIP_PENDING_LIVE = '영상이 아직 도착하지 않았습니다. 도착하면 여기에 자동으로 나타납니다.';

export function EventCard({
  event: e,
  highlight,
  open,
  onToggle,
  onExpired,
  clipPendingNote = CLIP_PENDING_LIVE,
  onEditDescription,
  onDelete,
}: EventCardProps) {
  const info = typeInfo(e);
  const subject = subjectLabel(e);
  /** 썸네일 배지 — 클립뿐 아니라 체류 전체 녹화도 영상으로 센다 (lib/eventKinds.ts cardMedia) */
  const media = cardMedia(e);
  // 서버 렌더러 문장이 동반 대상을 이미 담으면 "함께:" 줄은 숨긴다 (companionsLine, 사용자 결정 B)
  const companions = companionsLine(e);
  /** 자리 떠남이면 "12분 머묾" (서버 dwellSec 이 있을 때만) */
  const dwell = leavingDwell(e);
  /** 시작이 접힌 자리 떠남이면 "머물기 시작 15:21" (서버 stayStart, 12-07) */
  const started = stayStartLabel(e);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // 닫은 뒤 카드로 포커스를 돌려준다 (대화상자가 언마운트된 다음 틱 — 열려 있는 동안 바깥은 inert)
  function close() {
    onToggle();
    window.setTimeout(() => buttonRef.current?.focus(), 0);
  }

  return (
    <li className={`evc evc--${info.tone}${highlight ? ' evc--unread' : ''}`}>
      <button
        ref={buttonRef}
        type="button"
        className="evc__button"
        data-event-id={e.eventId}
        aria-haspopup="dialog"
        onClick={onToggle}
      >
        <span className="evc__media">
          <CardThumbnail event={e} icon={info.icon} onExpired={onExpired} />
          <span className="evc__badges">
            {highlight ? <span className="pill pill--new">새 이벤트</span> : <span />}
            {media === 'video' || media === 'live' ? (
              <span className="evc__kind">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 5v14l11-7L8 5Z" />
                </svg>
                {media === 'live' ? '실시간' : '영상'}
              </span>
            ) : media === 'photo' ? (
              <span className="evc__kind">사진</span>
            ) : null}
          </span>
          {dwell || started || e.arrivedVia ? (
            <span className="evc__chips">
              {/* 같은 도착의 "이동해 멈춤" 이 이 카드에 접혔다 (서버 6bbeca4) — 장면은 대화상자에서 연다 */}
              {e.arrivedVia ? <span className="evc__chip">이동 후</span> : null}
              {started ? <span className="evc__chip">{started}</span> : null}
              {dwell ? <span className="evc__chip">{dwell}</span> : null}
            </span>
          ) : null}
        </span>
        <span className="evc__body">
          <span className="evc__title">
            <span className="evc__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d={info.icon} />
              </svg>
            </span>
            <span className="evc__type">{info.label}</span>
            {subject ? <span className="evc__subject">· {subject}</span> : null}
          </span>
          {e.description ? <span className="evc__desc">{e.description}</span> : null}
          {/* "함께:" 는 설명과 따로 1줄(말줄임) — 설명 문장이 동반 대상을 담으면 companionsLine 이 null (사용자 결정 B) */}
          {companions ? <span className="evc__with">함께: {companions}</span> : null}
          <span className="evc__meta">
            <span>{formatShortDateTime(e.occurredAt)}</span>
            <span className="mono">{e.cameraId}</span>
          </span>
        </span>
      </button>
      {open ? (
        <EventDialog
          event={e}
          onClose={close}
          onExpired={onExpired}
          clipPendingNote={clipPendingNote}
          onEditDescription={
            onEditDescription && isTaggable(e.type)
              ? () => {
                  // 대화상자를 겹쳐 열지 않는다(검토 A1): 이 대화상자를 닫고 설명 고치기를 연다.
                  // 고치기가 닫히면 TagEditDialog 가 이 카드(없으면 정해진 대체 대상)로 포커스를 돌려준다 (lib/focusCard.ts)
                  onToggle();
                  onEditDescription();
                }
              : undefined
          }
          onDelete={
            onDelete && isDeletable(e.type)
              ? () => {
                  // 설명 고치기와 같은 규칙: 이 대화상자를 닫고(재생도 멈춤) 확인 창을 연다 — 겹쳐 열지 않는다
                  onToggle();
                  onDelete();
                }
              : undefined
          }
        />
      ) : null}
    </li>
  );
}

/** 대화상자 안에서 여는 접힌 장면: 도착 전 이동(arrivedVia) · 체류 시작(stayStart, 자리 떠남 카드) */
type SideStep = 'via' | 'start';

/**
 * 카드 대화상자. 체류 카드에 "이동해 멈춤" 이 접혀 있으면(arrivedVia) [도착 전 이동 장면 보기] 로 같은 대화상자 안에서
 * 그 장면(GET /api/events/{id})을 보여 주고 [돌아가기] 로 돌아온다 — 대화상자를 겹쳐 열지 않는다(검토 A1 과 같은 규칙).
 * 자리 떠남 카드에 체류 시작이 접혀 있으면(stayStart, 서버 1529794) [시작 장면 보기] 도 같은 방식으로 연다.
 * 접힌 장면에는 "설명 고치기" 를 두지 않는다(카드의 설명 고치기는 이 카드 이벤트에 묶여 있다).
 */
function EventDialog({
  event: e,
  onClose,
  onExpired,
  clipPendingNote,
  onEditDescription,
  onDelete,
}: {
  event: FeedEvent;
  onClose: () => void;
  onExpired: () => void;
  clipPendingNote: string;
  onEditDescription?: () => void;
  onDelete?: () => void;
}) {
  const [step, setStep] = useState<'main' | SideStep>('main');
  const [via, setVia] = useState<ViaState>({ status: 'loading' });
  /** 다시 받기(오류 재시도·서명 링크 만료) 신호 */
  const [viaTry, setViaTry] = useState(0);
  const [refocus, setRefocus] = useState<SideStep | 'back' | null>(null);
  const viaButtonRef = useRef<HTMLButtonElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const viaId = e.arrivedVia?.eventId ?? null;
  const stayStart = stayStartOf(e);
  const startId = stayStart?.eventId ?? null;
  /** 지금 보여 주는 접힌 장면의 id (본 장면이면 null) */
  const sideId = step === 'via' ? viaId : step === 'start' ? startId : null;
  // 가리키는 장면이 다른 이벤트로 바뀌거나 다른 접힌 장면으로 가면 재시도 횟수·상태를 처음으로 — 옛 장면이 잠깐 남지 않게 (재검토 nit)
  const sideKey = `${step}|${sideId ?? ''}`;
  const [viaFor, setViaFor] = useState(sideKey);
  if (viaFor !== sideKey) {
    setViaFor(sideKey);
    setViaTry(0);
    setVia({ status: 'loading' });
  }

  useEffect(() => {
    if (step === 'main') return;
    // 목록 재조회로 이 카드의 arrivedVia·stayStart 가 없어졌으면(접기가 풀림 등) "불러오는 중…" 에 멈추지 않게 본 장면으로 (검토 S3)
    if (!sideId) {
      setStep('main');
      setRefocus(step);
      return;
    }
    const ctrl = new AbortController();
    setVia((prev) => viaStart(prev, viaTry > 0));
    eventApi
      .get(sideId, ctrl.signal)
      .then((event) => setVia({ status: 'ready', event }))
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        const next = viaFailure(err instanceof ApiError ? err.status : null, errorMessage(err));
        if (next) setVia(next);
      });
    return () => ctrl.abort();
  }, [step, sideId, viaTry]);

  useEffect(() => {
    // 돌아오면 그 장면을 연 버튼으로, 그 버튼이 없어졌으면(재조회로 arrivedVia·stayStart 사라짐) [닫기] 로 — body 로 떨어지지 않게 (재검토 nit)
    if (refocus === 'via' && step === 'main') (viaButtonRef.current ?? closeRef.current)?.focus();
    if (refocus === 'start' && step === 'main') (startButtonRef.current ?? closeRef.current)?.focus();
    if (refocus === 'back' && step !== 'main') backRef.current?.focus();
    if (refocus) setRefocus(null);
  }, [refocus, step]);

  const info = typeInfo(e);

  if (step !== 'main') {
    const from = step;
    const shown = via.status === 'ready' ? via.event : null;
    const title =
      from === 'via'
        ? shown
          ? `${typeInfo(shown).label} · 도착 전 장면`
          : '도착 전 이동 장면'
        : shown
          ? `${typeInfo(shown).label} · 시작 장면`
          : '체류 시작 장면';
    return (
      <Dialog title={title} wide onClose={onClose}>
        <div className="evd">
          <p className="evd__via">
            <button
              ref={backRef}
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                setStep('main');
                setRefocus(from);
              }}
            >
              ← {info.label} 장면으로 돌아가기
            </button>
          </p>
          {via.status === 'loading' ? (
            <p className="clip-note" role="status">
              불러오는 중…
            </p>
          ) : via.status === 'notFound' ? (
            <p className="clip-note" role="status">
              이 장면을 찾을 수 없습니다. 삭제되었을 수 있습니다.
            </p>
          ) : via.status === 'error' ? (
            <div className="clip-note">
              <p>{via.message}</p>
              <button type="button" className="btn btn--secondary btn--small" onClick={() => setViaTry((n) => n + 1)}>
                다시 시도
              </button>
            </div>
          ) : (
            <EventDetail event={via.event} onExpired={() => setViaTry((n) => n + 1)} clipPendingNote={clipPendingNote} />
          )}
        </div>
        <div className="dialog__actions">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={info.label} wide onClose={onClose}>
      <div className="evd">
        {e.arrivedVia ? (
          <p className="evd__via">
            <button
              ref={viaButtonRef}
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                setStep('via');
                setRefocus('back');
              }}
            >
              도착 전 이동 장면 보기 ({formatShortDateTime(e.arrivedVia.occurredAt)})
            </button>
          </p>
        ) : null}
        {stayStart ? (
          // 접힌 체류 시작(서버 stayStart) — 녹화가 없는 체류의 시작 장면도 여기서 연다. 재생은 그대로(체류 전체 녹화)
          <p className="evd__via">
            <button
              ref={startButtonRef}
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                setStep('start');
                setRefocus('back');
              }}
            >
              머물기 시작 장면 보기
            </button>
          </p>
        ) : null}
        <EventDetail event={e} onExpired={onExpired} clipPendingNote={clipPendingNote} />
      </div>
      <div className="dialog__actions">
        {/* 삭제는 맨 왼쪽에 떨어뜨려 둔다 — [닫기] 옆에서 잘못 누르지 않게. 눌러도 확인 창을 거친다 */}
        {onDelete ? (
          <button type="button" className="btn btn--danger-ghost dialog__action-start" onClick={onDelete}>
            삭제
          </button>
        ) : null}
        {onEditDescription ? (
          <button type="button" className="btn btn--secondary" onClick={onEditDescription}>
            설명 고치기
          </button>
        ) : null}
        <button ref={closeRef} type="button" className="btn btn--primary" onClick={onClose}>
          닫기
        </button>
      </div>
    </Dialog>
  );
}

/** 대화상자 본문: 시각·주체·카메라, 머문 시간, "함께:", 설명 전문, 영상(또는 사진). */
function EventDetail({ event: e, onExpired, clipPendingNote }: { event: FeedEvent; onExpired: () => void; clipPendingNote: string }) {
  const subject = subjectLabel(e);
  const photoOnly = !e.clip && isPhotoOnly(e.type);
  const companions = companionsLine(e);
  const dwell = leavingDwell(e);
  const started = stayStartLabel(e);
  /** 체류 전체 녹화(서버 recording). 있으면 이벤트 클립 대신 — 오류 때 "이벤트 영상으로 보기" 로 클립으로 돌아갈 수 있다 */
  const rec = validRecording(e.recording);
  // 열 때 녹화가 없었으면(서버가 live 앞 조각을 기다리는 동안 null) 클립으로 시작 — 나중에 값이 생겨도 보던 클립을 끊지 않고
  // [체류 전체 영상으로] 버튼만 나타난다 (12-05 사용자 결정)
  const [useClip, setUseClip] = useState(() => rec === null);
  /** 전환 버튼을 누르면 그 버튼이 사라지므로 새로 보이는 쪽으로 포커스 (검토 S4) */
  const [focusTo, setFocusTo] = useState<'recording' | 'toggle' | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // 다른 이벤트를 보이면 녹화/클립 선택을 처음으로 (검토 nit)
  const [shownId, setShownId] = useState(e.eventId);
  if (shownId !== e.eventId) {
    setShownId(e.eventId);
    setUseClip(rec === null);
    setFocusTo(null);
  }
  useEffect(() => {
    if (focusTo !== 'toggle') return;
    toggleRef.current?.focus();
    setFocusTo(null);
  }, [focusTo]);
  return (
    <>
      <p className="evd__meta">
        {formatDateTime(e.occurredAt)}
        {subject ? <> · {subject}</> : null} · <span className="mono">{e.cameraId}</span>
      </p>
      {started ? <p className="evd__with">{started}</p> : null}
      {dwell ? <p className="evd__with">머문 시간: {formatDwell(e.dwellSec)}</p> : null}
      {companions ? <p className="evd__with">함께: {companions}</p> : null}
      {e.description ? <p className="evd__desc">{e.description}</p> : null}
      {photoOnly ? (
        <PhotoPanel url={e.snapshotUrl} onExpired={onExpired} />
      ) : rec && !useClip ? (
        <RecordingPlayer
          rec={rec}
          leaving={isLeaving(e)}
          autoFocus={focusTo === 'recording'}
          onFallback={
            e.clip
              ? () => {
                  setUseClip(true);
                  setFocusTo('toggle');
                }
              : null
          }
        />
      ) : (
        <>
          {rec ? (
            <p className="evd__via">
              <button
                ref={toggleRef}
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => {
                  setUseClip(false);
                  setFocusTo('recording');
                }}
              >
                체류 전체 영상으로
              </button>
            </p>
          ) : null}
          <ClipPanel
            clip={e.clip}
            onExpired={onExpired}
            pendingNote={clipPendingNote}
            words={isLeaving(e) ? LEAVE_WORDS : DETECT_WORDS}
          />
        </>
      )}
    </>
  );
}

/**
 * 카드 썸네일. 링크가 없거나 불러오지 못하면 같은 16:9 자리에 종류 아이콘과 문구(영상 도착 전 등)를 둔다.
 * 장식이 아니라 내용이지만, 카드 버튼의 글자가 같은 정보를 담으므로 alt 는 비운다(화면 낭독기가 두 번 읽지 않게).
 */
function CardThumbnail({ event, icon, onExpired }: { event: FeedEvent; icon: string; onExpired: () => void }) {
  const thumb = cardThumb(event);
  const { src, onError, onLoad } = useSignedSrc(thumb.url, onExpired);
  if (!src) {
    return (
      <span className="evc__placeholder">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={icon} />
        </svg>
        <span>{thumb.url ? '미리보기 없음' : thumb.emptyLabel}</span>
      </span>
    );
  }
  return (
    <img
      className={thumb.fit === 'top' ? 'evc__img evc__img--top' : 'evc__img'}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onError}
      onLoad={onLoad}
    />
  );
}

/**
 * 처음 보는 사람 이벤트: 엣지가 영상을 만들지 않고 사진(스냅샷)만 보낸다 → 클립 대신 사진.
 * 사진은 업로드가 비동기라 이벤트 직후엔 null 이 흔하다 — 저장되면 서버가 event.updated 를 보내 피드가 다시 받는다.
 * 링크가 만료돼 로드에 실패하면 onExpired(목록 재조회, 1회).
 */
function PhotoPanel({ url, onExpired }: { url: string | null; onExpired: () => void }) {
  const candidatesLink = (
    <a className="clip-note__link" href="#/candidates">
      후보 화면에서 보기
    </a>
  );
  if (!url) {
    return (
      <p className="clip-note">
        사진이 아직 도착하지 않았습니다. 이 이벤트는 영상 대신 사진만 저장됩니다. {candidatesLink}
        <span className="clip-note__hint">이미 이름을 붙인 사람은 ‘등록된 사람’ 화면에 있습니다.</span>
      </p>
    );
  }
  return (
    <div className="ev-photo">
      <SignedImage url={url} alt="감지된 사람 사진" className="ev-photo__img" onExpired={onExpired} />
      <p className="ev-photo__note muted">
        영상 없이 사진만 저장되는 이벤트입니다. 이름을 붙이려면 {candidatesLink}
      </p>
    </div>
  );
}

function ClipPanel({
  clip,
  onExpired,
  pendingNote,
  words,
}: {
  clip: Clip | null;
  onExpired: () => void;
  pendingNote: string;
  words: MomentWords;
}) {
  if (!clip) {
    return <p className="clip-note">{pendingNote}</p>;
  }
  if (clip.contentType !== 'video/mp4') {
    return <p className="clip-note">이 형식의 영상({clip.contentType})은 브라우저에서 재생할 수 없습니다.</p>;
  }
  return <ClipVideo clip={clip} onExpired={onExpired} words={words} />;
}

/**
 * 영상 재생. 시작 위치 = 그 이벤트의 자기 창 시작(감지 N초 전 — 서버 playFromSec, 없으면 감지 순간), lib/playback.ts.
 * "감지 시점으로" 버튼은 언제나 감지 순간(eventTime − startTime)으로 간다. 둘 다 영상 길이 안일 때만 이동한다.
 * 자리 떠남(체류 끝)은 같은 순간을 "떠난 시점" 이라 부른다 (words, 12-04).
 */
function ClipVideo({ clip, onExpired, words }: { clip: Clip; onExpired: () => void; words: MomentWords }) {
  const video = useSignedSrc(clip.url, onExpired);
  const poster = useSignedSrc(clip.keyframeUrl, onExpired);
  const ref = useRef<HTMLVideoElement>(null);
  /** 영상 길이 (loadedmetadata 전에는 NaN = 모름) — 문구·버튼을 실제 이동과 같은 규칙으로 맞춘다 */
  const [duration, setDuration] = useState(Number.NaN);
  /** 처음 재생 때 다시 이동하기는 한 번만 (iOS Safari 대비) */
  const retried = useRef(false);
  const moment = eventSeekTarget(clip, duration);
  const note = playbackNote(clip, duration, words);

  function onMetadata() {
    const v = ref.current;
    if (!v) return;
    setDuration(v.duration);
    retried.current = false;
    const start = playbackStart(clip, v.duration);
    if (start !== null && start > 0) v.currentTime = start;
  }

  function onPlay() {
    const v = ref.current;
    if (!v || retried.current) return;
    retried.current = true;
    const start = playbackStart(clip, v.duration);
    if (start !== null && shouldRetrySeek(v.currentTime, start)) v.currentTime = start;
  }

  function seekToEvent() {
    const v = ref.current;
    const target = eventSeekTarget(clip, v ? v.duration : Number.NaN);
    if (!v || target === null) return;
    v.currentTime = target;
  }

  if (!video.src) {
    return <p className="clip-note">영상을 불러오지 못했습니다. 잠시 후 다시 열어 보세요.</p>;
  }
  return (
    <div className="clip">
      <video
        key={video.src}
        ref={ref}
        className="clip__video"
        src={video.src}
        poster={poster.src ?? undefined}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={onMetadata}
        onPlay={onPlay}
        onLoadedData={video.onLoad}
        onError={video.onError}
      >
        이 브라우저는 영상 재생을 지원하지 않습니다.
      </video>
      {note !== null || moment !== null ? (
        <div className="clip__bar">
          {note !== null ? <span className="muted">{note}</span> : <span />}
          {moment !== null ? (
            <button type="button" className="btn btn--ghost btn--small" onClick={seekToEvent}>
              {words.at}으로
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
