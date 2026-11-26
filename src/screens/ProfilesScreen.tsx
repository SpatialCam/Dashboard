import { Placeholder, type SkeletonScreenProps } from './Placeholder';

// TODO(4d-4): 등록된 사람 목록(썸네일·이름·묶인 후보 수), 이름 변경, 삭제(확인 단계), SSE 재조회
export function ProfilesScreen(props: SkeletonScreenProps) {
  return (
    <Placeholder {...props} title="등록된 사람" sub="이름을 붙인 사람들입니다.">
      등록된 사람의 이름 변경·삭제 기능이 곧 이 화면에 제공됩니다.
    </Placeholder>
  );
}
