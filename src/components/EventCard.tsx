import { useRef } from 'react';
import type { Clip, FeedEvent } from '../api/types';
import { CLASS_PERSON, isPhotoOnly, nonPersonKind, subjectLabel } from '../lib/eventKinds';
import { SignedImage } from './SignedImage';
import { formatDateTime } from '../lib/format';
import { useSignedSrc } from '../lib/useSignedSrc';

/*
 * 이벤트 카드 1장 (피드·검색 공용): 종류 아이콘·문구, 시각·주체(사람 이름·동물 종류)·카메라, "함께: …", 설명,
 * 펼치면 클립(감지 시점부터 재생) — 처음 보는 사람은 클립 대신 사진.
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
const ICON_OTHER = 'M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';

/** 서버 type 이름 → 화면 문구. 모르는 종류(UNRECOGNIZED 등)도 "기타 이벤트" 로 보여 준다. */
function typeInfo(e: FeedEvent): TypeInfo {
  switch (e.type) {
    case 'FALL':
      return { label: '넘어짐', tone: 'alert', icon: ICON_ALERT };
    case 'UNKNOWN_DETECTED':
      return { label: '처음 보는 사람', tone: 'person', icon: ICON_PERSON };
    case 'LOITERING':
      return { label: '오래 머무름', tone: 'normal', icon: ICON_CLOCK };
    case 'TRANSIT':
      return { label: '이동', tone: 'normal', icon: ICON_MOVE };
    default:
      return { label: `기타 이벤트 (${e.typeCode})`, tone: 'normal', icon: ICON_OTHER };
  }
}

/**
 * "함께: 엄마, 미등록 사람 2명, 강아지" — 등록된 사람은 이름을 하나씩, 이름 모르는 사람은 엣지가 로컬 id 를 붙였든
 * (unknown-N) 못 붙였든(미해석) 사용자에게는 같은 "미등록 사람" 이라 한 묶음으로 센다. 동물은 종류별로 센다.
 * 각 묶음은 처음 나온 자리에 둬서 서버 순서(등록 → 미등록 → 미해석 → 동물)를 유지한다.
 */
function companionsLabel(e: FeedEvent): string | null {
  const list = e.companions ?? [];
  if (list.length === 0) return null;
  const parts: { label: string; unit: string; count: number }[] = [];
  const groups = new Map<string, (typeof parts)[number]>();
  for (const c of list) {
    if (c.personName) {
      parts.push({ label: c.personName, unit: '', count: 1 });
      continue;
    }
    const kind = c.classId === CLASS_PERSON ? { name: '미등록 사람', unit: '명' } : nonPersonKind(c.classId);
    const group = groups.get(kind.name);
    if (group) {
      group.count++;
    } else {
      const part = { label: kind.name, unit: kind.unit, count: 1 };
      groups.set(kind.name, part);
      parts.push(part);
    }
  }
  return parts.map((p) => (p.count > 1 ? `${p.label} ${p.count}${p.unit}` : p.label)).join(', ');
}

interface EventCardProps {
  event: FeedEvent;
  highlight: boolean;
  open: boolean;
  onToggle: () => void;
  onExpired: () => void;
  /**
   * 클립이 아직 없을 때의 안내. 기본은 피드 문구(클립 도착 신호로 목록이 다시 받아져 자동으로 나타남).
   * 신호로 다시 받지 않는 화면(검색)은 사용자가 할 일을 알려 주는 문구를 넘긴다.
   */
  clipPendingNote?: string;
}

const CLIP_PENDING_LIVE = '영상이 아직 도착하지 않았습니다. 도착하면 여기에 자동으로 나타납니다.';

export function EventCard({
  event: e,
  highlight,
  open,
  onToggle,
  onExpired,
  clipPendingNote = CLIP_PENDING_LIVE,
}: EventCardProps) {
  const info = typeInfo(e);
  const subject = subjectLabel(e);
  const photoOnly = !e.clip && isPhotoOnly(e.type);
  const companions = companionsLabel(e);
  const panelId = `ev-panel-${e.eventId}`;
  return (
    <li className={`ev ev--${info.tone}${highlight ? ' ev--unread' : ''}${open ? ' ev--open' : ''}`}>
      <button type="button" className="ev__head" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <span className="ev__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d={info.icon} />
          </svg>
        </span>
        <span className="ev__main">
          <span className="ev__title">
            {info.label}
            {highlight ? <span className="pill pill--new">새 이벤트</span> : null}
          </span>
          <span className="ev__meta">
            {formatDateTime(e.occurredAt)}
            {subject ? <> · {subject}</> : null} · <span className="mono">{e.cameraId}</span>
          </span>
          {companions ? <span className="ev__with">함께: {companions}</span> : null}
          {e.description ? <span className="ev__desc">{e.description}</span> : null}
        </span>
        <span className="ev__side">
          {e.clip ? (
            <span className="ev__clip">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5v14l11-7L8 5Z" />
              </svg>
              영상
            </span>
          ) : photoOnly && e.snapshotUrl ? (
            <span className="ev__clip">사진</span>
          ) : null}
          <svg className="ev__chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open ? (
        <div id={panelId} className="ev__panel">
          {photoOnly ? (
            <PhotoPanel url={e.snapshotUrl} onExpired={onExpired} />
          ) : (
            <ClipPanel clip={e.clip} onExpired={onExpired} pendingNote={clipPendingNote} />
          )}
        </div>
      ) : null}
    </li>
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

function ClipPanel({ clip, onExpired, pendingNote }: { clip: Clip | null; onExpired: () => void; pendingNote: string }) {
  if (!clip) {
    return <p className="clip-note">{pendingNote}</p>;
  }
  if (clip.contentType !== 'video/mp4') {
    return <p className="clip-note">이 형식의 영상({clip.contentType})은 브라우저에서 재생할 수 없습니다.</p>;
  }
  return <ClipVideo clip={clip} onExpired={onExpired} />;
}

/** 재생 시작 위치: eventTime - startTime (초). 영상 길이 안일 때만 이동한다. */
function eventOffset(clip: Clip): number | null {
  const offset = (Date.parse(clip.eventTime) - Date.parse(clip.startTime)) / 1000;
  return Number.isFinite(offset) && offset > 0 ? offset : null;
}

function ClipVideo({ clip, onExpired }: { clip: Clip; onExpired: () => void }) {
  const video = useSignedSrc(clip.url, onExpired);
  const poster = useSignedSrc(clip.keyframeUrl, onExpired);
  const ref = useRef<HTMLVideoElement>(null);
  const offset = eventOffset(clip);

  function seekToEvent() {
    const v = ref.current;
    if (!v || offset === null) return;
    if (Number.isFinite(v.duration) && offset >= v.duration) return;
    v.currentTime = offset;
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
        onLoadedMetadata={seekToEvent}
        onLoadedData={video.onLoad}
        onError={video.onError}
      >
        이 브라우저는 영상 재생을 지원하지 않습니다.
      </video>
      {offset !== null ? (
        <div className="clip__bar">
          <span className="muted">감지 시점({offset.toFixed(1)}초)부터 재생합니다.</span>
          <button type="button" className="btn btn--ghost btn--small" onClick={seekToEvent}>
            감지 시점으로
          </button>
        </div>
      ) : null}
    </div>
  );
}
