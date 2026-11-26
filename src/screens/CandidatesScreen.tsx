import { Placeholder, type SkeletonScreenProps } from './Placeholder';

// TODO(4d-4): 후보 카드(썸네일·감지 시각·카메라·제안), 다중 선택 → 이름 붙이기, 기존 사람에 붙이기, SSE 재조회
export function CandidatesScreen(props: SkeletonScreenProps) {
  return (
    <Placeholder {...props} title="후보" sub="아직 이름이 없는 사람들입니다. 이름을 붙여 등록하세요.">
      감지된 사람 목록과 이름 붙이기 기능이 곧 이 화면에 제공됩니다.
    </Placeholder>
  );
}
