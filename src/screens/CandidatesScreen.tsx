import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { profileApi, unknownApi } from '../api/endpoints';
import type { Profile, Unknown } from '../api/types';
import { CandidateScene } from '../components/CandidateScene';
import { Dialog } from '../components/Dialog';
import { PhotoDialog } from '../components/PhotoDialog';
import { SignedImage } from '../components/SignedImage';
import { useToast } from '../components/Toasts';
import { EmptyState, ErrorState, FormMessage, Spinner } from '../components/ui';
import { shortLocalId, similarGroups } from '../lib/candidates';
import { deletedEventIds, withoutEventIds } from '../lib/eventDelete';
import { formatDateTime } from '../lib/format';
import { useResource } from '../lib/useResource';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useStreamRefresh, useStreamSignal } from '../realtime/StreamContext';
import {
  MAX_NAME_LENGTH,
  mutationFailure,
  nameProblem,
  NoCameras,
  PageHead,
  RefreshError,
  SIGNED_URL_REFRESH_MS,
  type ScreenProps,
} from './common';

/** 화면에 보여 줄 후보 수 (서버 상한 200). */
const LIST_LIMIT = 50;
/** 한 요청당 후보 최대 개수 (서버 MAX_UNKNOWNS_PER_REQUEST). */
const MAX_SELECTION = 50;

type DialogState = { kind: 'register' } | { kind: 'attach' } | null;

export function CandidatesScreen({ hasCameras, onGoCameras }: ScreenProps) {
  if (!hasCameras) {
    return (
      <div className="page">
        <PageHead title="후보" sub="아직 이름이 없는 사람들입니다. 이름을 붙여 등록하세요." />
        <NoCameras onGoCameras={onGoCameras} />
      </div>
    );
  }
  return <Candidates />;
}

function Candidates() {
  const toast = useToast();
  const loadUnknowns = useCallback((signal: AbortSignal) => unknownApi.list(LIST_LIMIT, signal), []);
  const loadProfiles = useCallback((signal: AbortSignal) => profileApi.list(signal), []);
  const unknowns = useResource(loadUnknowns);
  const profiles = useResource(loadProfiles);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<DialogState>(null);
  /** 사진을 크게 보는 중인 후보 (eventId). 목록이 다시 와도 같은 후보의 새 서명 링크를 쓰도록 id 로 둔다 */
  const [viewing, setViewing] = useState<string | null>(null);

  // 두 목록을 다시 받는다. reload 는 실패·취소에도 resolve 하므로 기다려도 멈추지 않는다
  const refreshAll = useCallback(async () => {
    await Promise.all([unknowns.reload(), profiles.reload()]);
  }, [unknowns.reload, profiles.reload]);

  // 새 후보·썸네일 도착 → 후보 재조회. 사람 등록·변경 → 후보(묶인 후보가 빠짐)와 사람(붙이기 대상) 재조회.
  useStreamRefresh(['unknown.created', 'unknown.updated', 'profile.changed'], () => void unknowns.reload(), {
    intervalMs: SIGNED_URL_REFRESH_MS,
  });
  useStreamRefresh(['profile.changed'], () => void profiles.reload());

  /**
   * 이벤트 삭제로 사라진 후보(후보의 eventId = 그 감지 이벤트의 id) — 다음 목록이 올 때까지 바로 숨긴다. 새 목록이 오면 비운다.
   * 피드에서 감지 카드를 지우면 그 얼굴 사진과 후보가 같이 지워진다(등록·붙이기·장면 요청은 404).
   */
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const loaded = unknowns.state.status === 'ready' ? unknowns.state.data : null;
  useEffect(() => {
    setGone((prev) => (prev.size === 0 ? prev : new Set()));
  }, [loaded]);
  useStreamSignal((signal) => {
    if (signal.name !== 'event.deleted') return;
    const ids = deletedEventIds(signal.data);
    if (ids.length === 0) return;
    setGone((prev) => new Set([...prev, ...ids]));
    // 바로 다시 받는다 — 먼저 시작된 요청은 취소되므로(useResource) 새 목록은 삭제 뒤의 서버 상태다. 다른 사람의 이벤트
    // id 여도 한 번 더 받을 뿐이다(모르는 id 는 목록에서 빠지는 것이 없다).
    void unknowns.reload();
  });

  // 숨긴 것을 뺀 목록 하나로 카드·선택·크게 보기·비슷한 후보 묶음을 모두 그린다 — 지워진 후보를 가리키는 제안은
  // pickSimilar 가 목록에 없는 대상으로 보고 무시한다
  const list = useMemo(() => (loaded ? withoutEventIds(loaded, gone) : null), [loaded, gone]);
  const byId = useMemo(() => new Map((list ?? []).map((u) => [u.eventId, u])), [list]);
  // 같은 localId 가 여러 사람에게 있을 수 있다(옛 엣지는 재시작마다 번호 재사용) → localId 만으로 찾지 않고 서버가 고른
  // 행(targetEventId, 구 서버면 같은 as-of 규칙)을 쓰고, 그 연결을 양방향 이웃으로 묶는다 (lib/candidates.ts)
  const groups = useMemo(() => similarGroups(list ?? []), [list]);
  // 그사이 이름이 붙거나 지워져 목록에서 빠지면 undefined → 대화상자가 닫힌다
  const viewed = viewing !== null ? byId.get(viewing) : undefined;

  // 다른 화면에서 등록돼 목록에서 빠진 후보는 선택에서도 뺀다
  useEffect(() => {
    if (!list) return;
    setSelected((prev) => {
      const kept = prev.filter((id) => byId.has(id));
      return kept.length === prev.length ? prev : kept;
    });
  }, [list, byId]);

  const firstSelected = selected[0];
  const selectedCamera = firstSelected !== undefined ? (byId.get(firstSelected)?.cameraId ?? null) : null;
  const profileList = profiles.state.status === 'ready' ? profiles.state.data : [];
  const attachTargets = profileList.filter((p) => p.cameraId === selectedCamera);

  function toggle(u: Unknown) {
    if (selected.includes(u.eventId)) {
      setSelected(selected.filter((id) => id !== u.eventId));
    } else if (selected.length >= MAX_SELECTION) {
      toast.push(`한 번에 최대 ${MAX_SELECTION}개까지 선택할 수 있습니다.`, 'error');
    } else {
      setSelected([...selected, u.eventId]);
    }
  }

  /** "다른 후보와 비슷함" → 그 후보들과 함께 선택 (같은 사람의 파편을 한 번에 묶기). */
  function selectWithSimilar(u: Unknown, similar: readonly Unknown[]) {
    const next = [...selected];
    let skipped = false;
    for (const id of [u.eventId, ...similar.map((c) => c.eventId)]) {
      if (next.includes(id)) continue;
      if (next.length < MAX_SELECTION) next.push(id);
      else skipped = true;
    }
    setSelected(next);
    if (skipped) toast.push(`한 번에 최대 ${MAX_SELECTION}개까지 선택할 수 있습니다.`, 'error');
  }

  async function attachOne(u: Unknown, profileId: string, name: string): Promise<void> {
    try {
      await profileApi.attach(profileId, [u.eventId]);
      toast.push(`‘${name}’에 후보를 붙였습니다.`, 'success');
    } catch (err) {
      const failure = mutationFailure(err);
      if (failure.kind !== 'none') toast.push(failure.message, 'error');
    }
    // 목록이 다시 올 때까지 카드 버튼의 잠금을 유지한다(useSingleFlight 가 이 Promise 를 기다림) — 그 전에 풀리면
    // 아직 남아 있는 같은 카드를 또 눌러 409 "먼저 처리됨" 이 뜬다
    await refreshAll();
  }

  // 다이얼로그는 여기서 닫히므로(잠금도 함께 사라짐) 재조회를 기다리지 않는다
  function onDone(message: string) {
    setDialog(null);
    setSelected([]);
    toast.push(message, 'success');
    void refreshAll();
  }

  function onStale(message: string) {
    setDialog(null);
    toast.push(message, 'error');
    void refreshAll();
  }

  let body;
  if (unknowns.state.status === 'loading') {
    body = <Spinner />;
  } else if (unknowns.state.status === 'error') {
    body = <ErrorState message={unknowns.state.message} onRetry={() => void unknowns.reload()} />;
  } else if (!list || list.length === 0) {
    body = (
      <EmptyState title="이름을 붙일 후보가 없습니다">
        카메라가 처음 보는 사람을 감지하면 여기에 나타납니다. 이 화면을 열어 두면 바로 갱신됩니다.
      </EmptyState>
    );
  } else {
    const data = list;
    // "최근 N명까지" 안내는 서버가 준 개수로 판단한다 — 방금 숨긴 카드 때문에 사라지지 않게
    const capped = unknowns.state.data.length >= LIST_LIMIT;
    body = (
      <>
        <RefreshError message={unknowns.state.refreshError} onRetry={() => void unknowns.reload()} />
        <ul className="cand-grid">
          {data.map((u) => {
            // 서버가 엣지 로컬 id 를 등록된 사람으로 풀어 name 을 채워 준다. name 이 없고 localId 가 있으면 아직
            // 이름 없는 다른 후보와 비슷하다는 뜻(같은 카메라). 둘 다 없으면 삭제된 사람 → 제안을 보여 주지 않는다.
            const s = u.suggestion;
            const suggestion: Suggested | null = !s
              ? null
              : s.name
                ? { profileId: s.profileId, name: s.name }
                : s.localId
                  ? { profileId: s.profileId, name: null }
                  : null;
            // u 가 가리키는 후보 + u 를 가리키는 후보. 비어 있으면 버튼을 숨긴다 (lib/candidates.ts similarGroups)
            const similar = groups.get(u.eventId) ?? [];
            return (
              <CandidateCard
                key={u.eventId}
                unknown={u}
                suggestion={suggestion}
                selected={selected.includes(u.eventId)}
                blocked={selectedCamera !== null && u.cameraId !== selectedCamera}
                similar={similar}
                onToggle={() => toggle(u)}
                onSelectWithSimilar={(s) => selectWithSimilar(u, s)}
                onAttach={(profileId, name) => attachOne(u, profileId, name)}
                onExpired={unknowns.reloadSoon}
                onExpand={() => setViewing(u.eventId)}
              />
            );
          })}
        </ul>
        {capped ? (
          <p className="muted list-note">최근 감지된 {LIST_LIMIT}명까지 보여 줍니다. 이름을 붙이면 다음 후보가 나타납니다.</p>
        ) : null}
      </>
    );
  }

  return (
    <div className={`page${selected.length > 0 ? ' page--with-bar' : ''}`}>
      <PageHead
        title="후보"
        sub="아직 이름이 없는 사람들입니다. 같은 사람을 여러 장 선택해 한 번에 이름을 붙일 수 있습니다."
      />
      {body}

      {selected.length > 0 ? (
        <div className="action-bar" role="region" aria-label="선택한 후보">
          <span className="action-bar__count" aria-live="polite">
            {selected.length}개 선택
          </span>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setSelected([])}>
            선택 해제
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--small"
            onClick={() => setDialog({ kind: 'attach' })}
            disabled={attachTargets.length === 0}
            title={attachTargets.length === 0 ? '이 카메라에 등록된 사람이 없습니다' : undefined}
          >
            기존 사람에 붙이기
          </button>
          <button type="button" className="btn btn--primary btn--small" onClick={() => setDialog({ kind: 'register' })}>
            이름 붙이기
          </button>
        </div>
      ) : null}

      {viewed ? (
        <PhotoDialog
          title={`후보 사진 · ${formatDateTime(viewed.detectedAt)}`}
          photoUrl={viewed.snapshotUrl}
          photoAlt={`감지된 사람 ${shortLocalId(viewed.localId)}`}
          scene={<CandidateScene key={viewed.eventId} eventId={viewed.eventId} />}
          onClose={() => setViewing(null)}
          onExpired={unknowns.reloadSoon}
        />
      ) : null}

      {/* 선택한 후보가 모두 사라지면(다른 곳에서 등록·삭제) 대화상자도 닫힌다 — 0개로 보내면 400 */}
      {dialog?.kind === 'register' && selected.length > 0 ? (
        <RegisterDialog
          ids={selected}
          onClose={() => setDialog(null)}
          onDone={(name) => onDone(`‘${name}’ 이름으로 등록했습니다.`)}
          onStale={onStale}
        />
      ) : null}
      {dialog?.kind === 'attach' && selected.length > 0 ? (
        <AttachDialog
          ids={selected}
          targets={attachTargets}
          onClose={() => setDialog(null)}
          onDone={(name) => onDone(`‘${name}’에 후보 ${selected.length}개를 붙였습니다.`)}
          onStale={onStale}
        />
      ) : null}
    </div>
  );
}

/** 화면에 보여 줄 제안: name 이 있으면 등록된 사람(profileId 는 서버 프로필 id), 없으면 비슷한 다른 후보. */
interface Suggested {
  profileId: string;
  name: string | null;
}

interface CardProps {
  unknown: Unknown;
  suggestion: Suggested | null;
  selected: boolean;
  /** 다른 카메라의 후보가 이미 선택돼 있어 함께 묶을 수 없음 */
  blocked: boolean;
  /** 함께 선택할 비슷한 후보들 (양방향 이웃, 자기 자신 제외). 빈 배열이면 버튼 없음 */
  similar: readonly Unknown[];
  onToggle: () => void;
  onSelectWithSimilar: (similar: readonly Unknown[]) => void;
  onAttach: (profileId: string, name: string) => Promise<void>;
  onExpired: () => void;
  /** 사진 크게 보기 */
  onExpand: () => void;
}

function CandidateCard({
  unknown: u,
  suggestion: s,
  selected,
  blocked,
  similar,
  onToggle,
  onSelectWithSimilar,
  onAttach,
  onExpired,
  onExpand,
}: CardProps) {
  // 중복 제출 방지: 두 번째 요청은 409 → "다른 곳에서 먼저 처리되었습니다" 가 보인다 (useSingleFlight, 카드마다 따로)
  const { busy: attaching, run } = useSingleFlight();
  const checkboxId = `cand-${u.eventId}`;

  return (
    <li className={`cand${selected ? ' cand--selected' : ''}${blocked ? ' cand--blocked' : ''}`}>
      <label className="cand__main" htmlFor={checkboxId}>
        <SignedImage url={u.snapshotUrl} alt={`감지된 사람 ${shortLocalId(u.localId)}`} className="cand__thumb" onExpired={onExpired} />
        {/* 체크박스는 화면에서 숨긴다(사용자 결정 12-03 — 선택은 카드 테두리로 보인다). 키보드·스크린리더용으로 실제 input 은
            남긴다: 카드(label)를 누르거나 포커스 뒤 Space 로 선택, 포커스는 카드 링으로 보인다(.cand:has(:focus-visible)) */}
        <span className="visually-hidden">
          <input id={checkboxId} type="checkbox" checked={selected} disabled={blocked} onChange={onToggle} />
          선택
        </span>
        <span className="cand__info">
          <span className="cand__time">{formatDateTime(u.detectedAt)}</span>
          <span className="cand__meta mono">{u.cameraId}</span>
          {blocked ? <span className="cand__note">다른 카메라 — 함께 묶을 수 없음</span> : null}
        </span>
      </label>
      {u.snapshotUrl ? (
        // label 밖에 둔다 — 안에 있으면 누를 때 선택이 바뀔 수 있다. 전파도 막는다(카드에 다른 클릭 처리가 생겨도 선택 불변)
        <button
          type="button"
          className="cand__expand"
          aria-label={`${formatDateTime(u.detectedAt)} 후보 사진 크게 보기`}
          title="크게 보기"
          onClick={(e) => {
            e.stopPropagation();
            onExpand();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
          </svg>
        </button>
      ) : null}
      {/* 자기 제안이 없어도 나중 후보가 이 후보를 가리키면(가장 오래된 후보) "비슷함" 과 버튼을 보인다 */}
      {s || similar.length > 0 ? (
        <div className="cand__suggest">
          {s?.name ? (
            <>
              <span className="cand__suggest-text">
                혹시 <strong>{s.name}</strong>?
              </span>
              <button
                type="button"
                className="btn btn--secondary btn--small btn--block"
                disabled={attaching}
                aria-busy={attaching || undefined}
                onClick={() => void run(() => onAttach(s.profileId, s.name ?? ''))}
              >
                {attaching ? '붙이는 중…' : `‘${s.name}’에 붙이기`}
              </button>
            </>
          ) : (
            <span className="cand__suggest-text muted">다른 후보와 비슷합니다</span>
          )}
          {similar.length > 0 && !blocked ? (
            <button
              type="button"
              className="btn btn--ghost btn--small btn--block"
              onClick={() => onSelectWithSimilar(similar)}
            >
              비슷한 후보 선택
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

interface FormDialogProps {
  ids: string[];
  onClose: () => void;
  onDone: (name: string) => void;
  onStale: (message: string) => void;
}

function RegisterDialog({ ids, onClose, onDone, onStale }: FormDialogProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 서버가 후보를 잠가 프로필은 하나만 생기지만, 두 번째는 409 라 성공했는데 "먼저 처리됨" 이 보인다
  const { busy, run, locked } = useSingleFlight();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    const problem = nameProblem(name);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const trimmed = name.trim();
    void run(async () => {
      try {
        const profile = await profileApi.register(trimmed, ids);
        onDone(profile.name);
      } catch (err) {
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

  return (
    <Dialog title="이름 붙이기" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="dialog__text">선택한 후보 {ids.length}개를 한 사람으로 묶어 등록합니다. 등록하면 카메라가 이 사람을 이름으로 알아봅니다.</p>
        <label className="field">
          <span className="field__label">이름</span>
          <input
            className="input"
            name="profile-name"
            autoComplete="off"
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            autoFocus
            required
          />
          <span className="field__hint">1~{MAX_NAME_LENGTH}자 (예: 엄마, 김철수)</span>
        </label>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
            {busy ? '등록 중…' : '등록'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AttachDialog({ ids, targets, onClose, onDone, onStale }: FormDialogProps & { targets: Profile[] }) {
  const [profileId, setProfileId] = useState<string | null>(targets.length === 1 ? (targets[0]?.profileId ?? null) : null);
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 두 번째는 409 → 성공했는데 "먼저 처리됨" 이 보인다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    if (!profileId) {
      setError('붙일 사람을 선택해 주세요.');
      return;
    }
    setError(null);
    const target = profileId;
    void run(async () => {
      try {
        const profile = await profileApi.attach(target, ids);
        onDone(profile.name);
      } catch (err) {
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

  return (
    <Dialog title="기존 사람에 붙이기" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="dialog__text">선택한 후보 {ids.length}개를 이미 등록된 사람에 더합니다.</p>
        <fieldset className="choice-list" disabled={busy}>
          <legend className="field__label">사람</legend>
          {targets.map((p) => (
            <label key={p.profileId} className="choice">
              <input
                type="radio"
                name="attach-target"
                value={p.profileId}
                checked={profileId === p.profileId}
                onChange={() => setProfileId(p.profileId)}
              />
              <span className="choice__name">{p.name}</span>
              <span className="choice__meta">후보 {p.localIds.length}개</span>
            </label>
          ))}
        </fieldset>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
            {busy ? '붙이는 중…' : '붙이기'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
