import { Placeholder, type SkeletonScreenProps } from './Placeholder';

// TODO(4d-4): 이벤트 피드(안 읽음 강조·클립 재생·더 보기), 읽음 지점(seen), 안 읽음 배지, SSE 재조회
export function EventsScreen(props: SkeletonScreenProps) {
  return (
    <Placeholder {...props} title="이벤트" sub="넘어짐 등 카메라가 감지한 상황입니다.">
      이벤트 목록과 영상 클립 재생이 곧 이 화면에 제공됩니다.
    </Placeholder>
  );
}
