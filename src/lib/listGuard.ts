/*
 * 이벤트 목록(피드·사람별)의 요청 경합 규칙 — React·fetch 없이 시험한다 (검토 S1·S3, 12-07).
 *
 * 목록은 두 가지 요청으로 채운다: 재조회(첫 페이지를 본 만큼 다시)와 더 보기(다음 페이지). 그 사이에 화면이 목록을 직접
 * 바꾸면(설명 저장 응답으로 제자리 교체, 삭제된 카드 빼기) 먼저 시작된 요청의 응답은 옛 스냅샷이다.
 *
 * - 재조회: 순번 하나. 새 재조회·invalidate() 뒤에 도착한 옛 응답은 isCurrent() 가 거짓이라 버린다.
 * - 더 보기: 응답을 버리면 페이지가 비므로 버리지 않는다. 진행 중에 지워진 id 를 모아 응답에서 빼고(finishMore),
 *   그런 일이 있었으면 stale=true 로 알려 화면이 한 번 더 재조회하게 한다 — 삭제 전 스냅샷이 지워진 카드를 되살리지 않게.
 */

export interface MoreToken {
  /** 이 더 보기가 진행되는 동안 지워진 id */
  readonly deleted: Set<string>;
}

export interface ListGuard {
  /** 새 재조회를 시작한다 → 그 순번. 이전 재조회의 응답은 버려진다. */
  startRefresh(): number;
  /** 이 순번의 재조회 응답을 써도 되는가 */
  isCurrent(id: number): boolean;
  /** 진행 중인 재조회를 버린다 (화면이 목록을 직접 바꿨다 — 호출자는 이어서 새 재조회를 건다) */
  invalidate(): void;
  /** 카드가 지워졌다: 진행 중인 재조회를 버리고, 진행 중인 더 보기에 그 id 를 적어 둔다 */
  noteDeleted(eventIds: readonly string[]): void;
  startMore(): MoreToken;
  /** 더 보기 응답에서 그사이 지워진 항목을 뺀다. stale = 뺄 것이 적혀 있었다(응답이 삭제 전 스냅샷일 수 있음) */
  finishMore<T extends { eventId: string }>(token: MoreToken, more: readonly T[]): { items: T[]; stale: boolean };
  /** 더 보기가 끝났다(성공·실패 모두) — 더는 적지 않는다 */
  endMore(token: MoreToken): void;
}

export function createListGuard(): ListGuard {
  let seq = 0;
  const loading = new Set<MoreToken>();
  return {
    startRefresh: () => ++seq,
    isCurrent: (id) => id === seq,
    invalidate: () => {
      seq++;
    },
    noteDeleted: (eventIds) => {
      seq++;
      for (const token of loading) for (const id of eventIds) token.deleted.add(id);
    },
    startMore: () => {
      const token: MoreToken = { deleted: new Set() };
      loading.add(token);
      return token;
    },
    finishMore: (token, more) => ({
      items: token.deleted.size === 0 ? [...more] : more.filter((e) => !token.deleted.has(e.eventId)),
      stale: token.deleted.size > 0,
    }),
    endMore: (token) => {
      loading.delete(token);
    },
  };
}
