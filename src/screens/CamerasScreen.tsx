import { useState, type FormEvent } from 'react';
import { cameraApi } from '../api/endpoints';
import { EmptyState, ErrorState, FormMessage, Spinner } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { errorMessage, isStatus } from '../lib/errors';
import { useSingleFlight } from '../lib/useSingleFlight';
import type { CamerasState } from './Shell';

const CAMERA_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

interface Props {
  cameras: CamerasState;
  reload: () => Promise<void>;
}

export function CamerasScreen({ cameras, reload }: Props) {
  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">카메라</h1>
        <p className="page__sub">내 계정에 등록한 카메라의 데이터만 볼 수 있습니다.</p>
      </div>
      <ClaimForm onClaimed={reload} />
      <section className="section" aria-labelledby="camera-list-title">
        <h2 id="camera-list-title" className="section__title">
          내 카메라
        </h2>
        <CameraList cameras={cameras} reload={reload} />
      </section>
    </div>
  );
}

function CameraList({ cameras, reload }: Props) {
  if (cameras.status === 'loading') return <Spinner />;
  if (cameras.status === 'error') return <ErrorState message={cameras.message} onRetry={() => void reload()} />;
  if (cameras.list.length === 0) {
    return (
      <EmptyState title="아직 등록한 카메라가 없습니다">
        위 양식에 기기에 인쇄된 카메라 ID와 기기 비밀번호를 입력해 등록하세요. 카메라를 등록해야 후보·사람·이벤트를 볼 수 있습니다.
      </EmptyState>
    );
  }
  return (
    <ul className="list">
      {cameras.list.map((c) => (
        <li key={c.cameraId} className="list__item camera-item">
          <span className="camera-item__icon" aria-hidden="true" />
          <span className="camera-item__body">
            <span className="camera-item__id mono">{c.cameraId}</span>
            <span className="camera-item__meta">등록 {formatDateTime(c.claimedAt)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ClaimForm({ onClaimed }: { onClaimed: () => Promise<void> }) {
  const [cameraId, setCameraId] = useState('');
  const [deviceSecret, setDeviceSecret] = useState('');
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  // 중복 제출 방지: 결과는 멱등(두 번째는 200 "이미 내 계정")이지만 기기 비밀번호 대조가 두 번 기록된다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    const id = cameraId.trim();
    const secret = deviceSecret.trim();
    if (!id || !secret) {
      setMessage({ tone: 'error', text: '카메라 ID와 기기 비밀번호를 입력해 주세요.' });
      return;
    }
    if (!CAMERA_ID_PATTERN.test(id)) {
      setMessage({ tone: 'error', text: '카메라 ID 형식이 올바르지 않습니다 (영문·숫자·. _ : - 1~64자).' });
      return;
    }
    setMessage(null);
    // 기기 비밀번호는 요청에만 쓰고 상태에서 바로 지운다 (보안 6.1)
    setDeviceSecret('');
    void run(async () => {
      try {
        const { camera, newlyClaimed } = await cameraApi.claim(id, secret);
        setCameraId('');
        setMessage({
          tone: 'success',
          text: newlyClaimed ? `카메라 ${camera.cameraId} 를 등록했습니다.` : `카메라 ${camera.cameraId} 는 이미 내 계정에 등록되어 있습니다.`,
        });
        await onClaimed();
      } catch (err) {
        setMessage({
          tone: 'error',
          // 서버는 이유(없는 ID / 틀린 비밀번호 / 다른 계정에 등록됨)를 구분해 주지 않는다
          text: isStatus(err, 400)
            ? '카메라 ID 또는 기기 비밀번호가 올바르지 않거나, 이미 다른 계정에 등록된 카메라입니다.'
            : errorMessage(err),
        });
      }
    });
  }

  return (
    <section className="card" aria-labelledby="claim-title">
      <h2 id="claim-title" className="section__title">
        카메라 등록
      </h2>
      <p className="card__hint">기기 뒷면 또는 배터리 덮개 안에 인쇄된 값을 입력하세요.</p>
      <form className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">카메라 ID</span>
          <input
            className="input mono"
            name="camera-id"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
            value={cameraId}
            onChange={(e) => setCameraId(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label className="field">
          <span className="field__label">기기 비밀번호</span>
          <input
            className="input mono"
            type="password"
            name="device-secret"
            autoComplete="off"
            value={deviceSecret}
            onChange={(e) => setDeviceSecret(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        {message ? <FormMessage tone={message.tone}>{message.text}</FormMessage> : null}
        <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
          {busy ? '등록 중…' : '등록'}
        </button>
      </form>
    </section>
  );
}
