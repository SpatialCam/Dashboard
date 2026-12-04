import { useCallback, useState, type FormEvent } from 'react';
import { profileApi } from '../api/endpoints';
import type { Profile } from '../api/types';
import { Dialog } from '../components/Dialog';
import { Avatar } from '../components/Avatar';
import { useToast } from '../components/Toasts';
import { EmptyState, ErrorState, FormMessage, Spinner } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { profileRoute } from '../lib/routes';
import { useResource } from '../lib/useResource';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useStreamRefresh } from '../realtime/StreamContext';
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

type DialogState = { kind: 'rename'; profile: Profile } | { kind: 'delete'; profile: Profile } | null;

export function ProfilesScreen({ hasCameras, onGoCameras }: ScreenProps) {
  if (!hasCameras) {
    return (
      <div className="page">
        <PageHead title="등록된 사람" sub="이름을 붙인 사람들입니다." />
        <NoCameras onGoCameras={onGoCameras} />
      </div>
    );
  }
  return <Profiles />;
}

function Profiles() {
  const toast = useToast();
  const load = useCallback((signal: AbortSignal) => profileApi.list(signal), []);
  const profiles = useResource(load);
  const [dialog, setDialog] = useState<DialogState>(null);

  useStreamRefresh(['profile.changed'], () => void profiles.reload(), { intervalMs: SIGNED_URL_REFRESH_MS });

  function onDone(message: string) {
    setDialog(null);
    toast.push(message, 'success');
    void profiles.reload();
  }

  function onStale(message: string) {
    setDialog(null);
    toast.push(message, 'error');
    void profiles.reload();
  }

  let body;
  if (profiles.state.status === 'loading') {
    body = <Spinner />;
  } else if (profiles.state.status === 'error') {
    body = <ErrorState message={profiles.state.message} onRetry={() => void profiles.reload()} />;
  } else if (profiles.state.data.length === 0) {
    body = (
      <EmptyState title="아직 등록한 사람이 없습니다">
        후보 화면에서 사람을 선택해 이름을 붙이면 여기에 나타납니다.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <RefreshError message={profiles.state.refreshError} onRetry={() => void profiles.reload()} />
        <ul className="list">
          {profiles.state.data.map((p) => (
            <li key={p.profileId} className="list__item person">
              {/* 사진·이름을 누르면 그 사람이 나온 이벤트 (상세 화면). 이름 변경·삭제 버튼은 링크 밖에 둔다 */}
              <a className="person__link" href={`#/${profileRoute(p.profileId)}`}>
                <Avatar url={p.snapshotUrl} crop={p.snapshotCrop} alt={`${p.name} 사진`} className="person__thumb" onExpired={profiles.reloadSoon} />
                <span className="person__body">
                  <span className="person__name">{p.name}</span>
                  <span className="person__meta">
                    후보 {p.localIds.length}개 · <span className="mono">{p.cameraId}</span>
                  </span>
                  <span className="person__meta">등록 {formatDateTime(p.createdAt)}</span>
                  <span className="person__more">
                    나온 이벤트 보기
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </span>
                </span>
              </a>
              <span className="person__actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--small"
                  onClick={() => setDialog({ kind: 'rename', profile: p })}
                  aria-label={`${p.name} 이름 변경`}
                >
                  이름 변경
                </button>
                <button
                  type="button"
                  className="btn btn--danger-ghost btn--small"
                  onClick={() => setDialog({ kind: 'delete', profile: p })}
                  aria-label={`${p.name} 삭제`}
                >
                  삭제
                </button>
              </span>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <div className="page">
      <PageHead title="등록된 사람" sub="이름을 붙인 사람들입니다. 카메라는 이 사람들을 이름으로 알아봅니다." />
      {body}
      {dialog?.kind === 'rename' ? (
        <RenameDialog
          profile={dialog.profile}
          onClose={() => setDialog(null)}
          onDone={(name) => onDone(`이름을 ‘${name}’(으)로 바꿨습니다.`)}
          onStale={onStale}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteDialog
          profile={dialog.profile}
          onClose={() => setDialog(null)}
          onDone={() => onDone(`‘${dialog.profile.name}’을(를) 삭제했습니다.`)}
          onStale={onStale}
        />
      ) : null}
    </div>
  );
}

interface DialogProps {
  profile: Profile;
  onClose: () => void;
  onStale: (message: string) => void;
}

function RenameDialog({ profile, onClose, onDone, onStale }: DialogProps & { onDone: (name: string) => void }) {
  const [name, setName] = useState(profile.name);
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 결과는 멱등이지만 version 이 한 번 더 올라 엣지 동기화가 한 번 더 일어난다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    const problem = nameProblem(name);
    if (problem) {
      setError(problem);
      return;
    }
    const trimmed = name.trim();
    if (trimmed === profile.name) {
      onClose();
      return;
    }
    setError(null);
    void run(async () => {
      try {
        const updated = await profileApi.rename(profile.profileId, trimmed);
        onDone(updated.name);
      } catch (err) {
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

  return (
    <Dialog title="이름 변경" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">새 이름</span>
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
          <span className="field__hint">1~{MAX_NAME_LENGTH}자</span>
        </label>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
            {busy ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** 삭제는 되돌릴 수 없고 엣지 카메라에서도 지워진다 → 반드시 확인 단계 (HANDOFF 5.6). */
function DeleteDialog({ profile, onClose, onDone, onStale }: DialogProps & { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 두 번째는 404 → 내가 지웠는데 "이미 삭제되었거나 접근할 수 없습니다" 가 보인다 (useSingleFlight)
  const { busy, run } = useSingleFlight();

  function confirm() {
    setError(null);
    void run(async () => {
      try {
        await profileApi.remove(profile.profileId);
        onDone();
      } catch (err) {
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

  return (
    <Dialog title={`‘${profile.name}’을(를) 삭제할까요?`} onClose={onClose} busy={busy}>
      <p className="dialog__text">
        삭제하면 이 사람의 얼굴 정보가 서버와 <strong>엣지 카메라에서도 지워지며 되돌릴 수 없습니다.</strong> 다시 알아보게
        하려면 새로 감지된 후보에 이름을 다시 붙여야 합니다.
      </p>
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <div className="dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy} autoFocus>
          취소
        </button>
        <button type="button" className="btn btn--danger" onClick={confirm} disabled={busy} aria-busy={busy || undefined}>
          {busy ? '삭제 중…' : '삭제'}
        </button>
      </div>
    </Dialog>
  );
}
