// 등록된 사람 "합쳐진 사진" 화면 규칙 테스트 (R2, 12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  canDetach,
  canEditCrop,
  cropDoneMessage,
  PHOTO_DONE,
  LAST_PHOTO_NOTE,
  photoFailure,
  pinAction,
  PROBLEM_INVALID_VECTOR,
  PROBLEM_LAST_CANDIDATE,
  PROBLEM_SNAPSHOT_UNAVAILABLE,
} from '../src/lib/profilePhotos.ts';

describe('canDetach (사용자 결정: 마지막 남은 사진은 뺄 수 없음)', () => {
  test('2장 이상이면 뺄 수 있고, 1장·0장이면 못 뺀다', () => {
    assert.equal(canDetach(2), true);
    assert.equal(canDetach(1), false);
    assert.equal(canDetach(0), false);
  });
});

describe('pinAction', () => {
  const url = 'https://example.test/s.jpg';

  test('대표가 아닌 사진 → 대표로', () => {
    assert.deepEqual(pinAction({ representative: false, snapshotUrl: url }, false), { kind: 'pin' });
    assert.deepEqual(pinAction({ representative: false, snapshotUrl: url }, true), { kind: 'pin' });
  });

  test('사진이 없는 후보는 대표로 쓸 수 없다 — 안내만', () => {
    assert.equal(pinAction({ representative: false, snapshotUrl: null }, false).kind, 'note');
  });

  test('사용자가 고른 대표 → 자동으로 되돌리기, 자동 대표·옛 서버(필드 없음) → 안내만', () => {
    assert.deepEqual(pinAction({ representative: true, snapshotUrl: url }, true), { kind: 'unpin' });
    assert.equal(pinAction({ representative: true, snapshotUrl: url }, false).kind, 'note');
    assert.equal(pinAction({ representative: true, snapshotUrl: url }, undefined).kind, 'note');
  });
});

describe('photoFailure', () => {
  test('빼기 404 = 이미 빠짐 → 닫고 알림', () => {
    assert.deepEqual(photoFailure('detach', 404, 3), { close: true, message: '이 사진은 이미 이 사람에서 빠졌습니다.' });
  });

  test('빼기 409 + type: last-candidate → 마지막 사진 안내, invalid-vector → 인식 정보 안내 (남은 장수와 무관)', () => {
    assert.deepEqual(photoFailure('detach', 409, 3, PROBLEM_LAST_CANDIDATE), { close: false, message: LAST_PHOTO_NOTE });
    const vector = photoFailure('detach', 409, 1, PROBLEM_INVALID_VECTOR);
    assert.equal(vector?.close, false);
    assert.ok(/알아볼 정보/.test(vector?.message ?? ''));
    assert.ok(!/이것뿐/.test(vector?.message ?? ''));
  });

  test('대표 지정 409 + snapshot-unavailable → 사진 없음 문구 (type 없을 때와 같음)', () => {
    assert.deepEqual(photoFailure('pin', 409, 2, PROBLEM_SNAPSHOT_UNAVAILABLE), photoFailure('pin', 409, 2, null));
  });

  test('빼기 409 에 모르는 type → type 없을 때처럼 남은 장수로', () => {
    assert.deepEqual(photoFailure('detach', 409, 1, 'urn:spatialcam:problem:other'), { close: false, message: LAST_PHOTO_NOTE });
  });

  test('빼기 409 type 없음(옛 서버): 화면에 1장뿐이면 마지막 사진 안내, 2장 이상이면 두 뜻을 함께 — 대화상자 안에', () => {
    assert.deepEqual(photoFailure('detach', 409, 1), { close: false, message: LAST_PHOTO_NOTE });
    const many = photoFailure('detach', 409, 3);
    assert.equal(many?.close, false);
    assert.ok(/알아볼 정보/.test(many?.message ?? ''));
    assert.ok(/이것뿐/.test(many?.message ?? ''));
  });

  test('대표 지정 404 → 닫기, 409(사진 없음) → 대화상자 안', () => {
    assert.equal(photoFailure('pin', 404, 2)?.close, true);
    assert.deepEqual(photoFailure('pin', 409, 2), { close: false, message: '사진 파일이 없어 대표 사진으로 쓸 수 없습니다.' });
  });

  test('지정 해제 404 = 사람이 없음 → 닫기', () => {
    assert.deepEqual(photoFailure('unpin', 404, 2), { close: true, message: '이 사람을 찾을 수 없습니다.' });
  });

  test('규칙에 없는 실패(400·500·409 해제)는 null → 공통 처리', () => {
    assert.equal(photoFailure('detach', 500, 3), null);
    assert.equal(photoFailure('pin', 400, 3), null);
    assert.equal(photoFailure('unpin', 409, 3), null);
  });
});

describe('보일 부분 고르기 (12-04)', () => {
  test('canEditCrop: 대표 사진이고 파일이 있을 때만', () => {
    assert.equal(canEditCrop({ representative: true, snapshotUrl: 'https://x/a.jpg' }), true);
    assert.equal(canEditCrop({ representative: true, snapshotUrl: null }), false);
    assert.equal(canEditCrop({ representative: false, snapshotUrl: 'https://x/a.jpg' }), false);
  });

  test('crop 실패: 404 닫기, 409 사진 없음 문구(대표 지정과 같음), 400 다시 고르기', () => {
    assert.equal(photoFailure('crop', 404, 2)?.close, true);
    assert.deepEqual(photoFailure('crop', 409, 2, PROBLEM_SNAPSHOT_UNAVAILABLE), photoFailure('pin', 409, 2, PROBLEM_SNAPSHOT_UNAVAILABLE));
    assert.equal(photoFailure('crop', 400, 2)?.close, false);
    assert.equal(photoFailure('pin', 400, 2), null);
  });

  test('cropDoneMessage: 서버가 영역을 모르면(응답에 snapshotCrop 없음) 성공처럼 말하지 않는다', () => {
    const crop = { x: 0, y: 0, w: 1, h: 0.4 };
    assert.deepEqual(cropDoneMessage({ snapshotCrop: crop }, crop), { message: PHOTO_DONE.crop, tone: 'success' });
    assert.equal(cropDoneMessage({}, crop).tone, 'error');
    // 기본으로 되돌리기(null)는 옛 서버에서도 결과가 같다(영역 없음)
    assert.equal(cropDoneMessage({}, null).tone, 'success');
    assert.equal(cropDoneMessage({ snapshotCrop: null }, null).tone, 'success');
  });
});
