import { Modal } from "./Modal";
import { CloseIcon } from "./Icons";

type Props = {
  open: boolean;
  onClose: () => void;
};

type ShortcutItem = {
  keys: string[];
  desc: string;
};

type ShortcutSection = {
  title: string;
  items: ShortcutItem[];
};

const SECTIONS: ShortcutSection[] = [
  {
    title: "탐색 & 지도",
    items: [
      { keys: ["←", "→"], desc: "이전 / 다음 사진 선택 (필름스트립 스크롤)" },
      { keys: ["⇧", "← / →"], desc: "선택 범위 확장 (연속 선택)" },
      { keys: ["⌘ / Ctrl", "A"], desc: "보이는 사진 전체 선택" },
      { keys: ["⌘ / Ctrl", "D"], desc: "전체 선택 해제" },
      { keys: ["F"], desc: "배치된 사진 모두 보기" },
      { keys: ["+", "−"], desc: "지도 확대 / 축소" },
      { keys: ["Space"], desc: "퀵뷰 크게 보기 (누르고 있으면 열림)" },
      { keys: ["Esc"], desc: "선택 해제 / 팝업 닫기" },
    ],
  },
  {
    title: "배치 & 편집",
    items: [
      {
        keys: ["지도 클릭"],
        desc: "선택한 미배치 사진을 한곳에 배치",
      },
      {
        keys: ["필름 드래그"],
        desc: "필름스트립에서 지도로 끌어다 놓아 바로 배치",
      },
      { keys: ["핀 드래그"], desc: "배치된 핀 위치 이동" },
      { keys: ["⌥ + 핀 드래그"], desc: "촬영 방향(화각 쐐기) 회전 설정" },
      { keys: ["⌘⇧C", "Ctrl+Shift+C"], desc: "선택 사진의 GPS 좌표 복사 (클립보드 동기화)" },
      { keys: ["⌘⇧V", "Ctrl+Shift+V"], desc: "선택 사진들에 좌표 붙여넣기" },
      { keys: ["⌘V", "Ctrl+V"], desc: "외부 좌표(십진수/DMS/지도 URL) 붙여넣기 또는 이동" },
      { keys: ["⌫", "Delete"], desc: "선택 사진 위치 지우기 (세션)" },
      {
        keys: ["우클릭"],
        desc: "사진·핀 메뉴 (크게 보기, 위치/방향 지우기, 되돌리기, 제외)",
      },
    ],
  },
  {
    title: "저장 & 실행 취소",
    items: [
      { keys: ["⌘Z", "Ctrl+Z"], desc: "실행 취소 (Undo)" },
      { keys: ["⇧⌘Z", "Ctrl+Shift+Z", "Ctrl+Y"], desc: "다시 실행 (Redo)" },
      { keys: ["⌘S", "Ctrl+S"], desc: "원본 사진에 GPS 정보 저장" },
      { keys: ["?"], desc: "단축키 안내 열기 / 닫기" },
    ],
  },
];

export function ShortcutHelpModal({ open, onClose }: Props) {
  if (!open) return null;

  return (
    <Modal labelledBy="shortcut-help-title" onDismiss={onClose}>
      <div
        className="pom-pop-in flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-[6px] border border-[var(--pom-line)] bg-[var(--pom-surface-elev)] text-[var(--pom-ink)] shadow-[var(--pom-shadow-lg)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="grid h-5 w-5 place-items-center rounded-[3px] bg-[var(--pom-accent-soft)] text-[11px] font-bold text-[var(--pom-link)]">
              ?
            </span>
            <h2
              id="shortcut-help-title"
              className="text-[14px] font-semibold text-[var(--pom-ink-strong)]"
            >
              단축키 안내
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-6 w-6 place-items-center rounded-[4px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
            title="닫기 (Esc)"
            aria-label="닫기"
          >
            <CloseIcon size={12} />
          </button>
        </div>

        <div className="pom-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="space-y-3 text-xs">
            {SECTIONS.map((sec) => (
              <div key={sec.title}>
                <h3 className="mb-1 border-b border-[var(--pom-line)]/70 pb-1 text-[11px] font-semibold tracking-wide text-[var(--pom-muted)]">
                  {sec.title}
                </h3>
                <div className="space-y-0.5">
                  {sec.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 rounded-[4px] px-2 py-1 transition hover:bg-[var(--pom-surface)]"
                    >
                      <span className="text-[var(--pom-ink)]">{item.desc}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.keys.map((k, kIdx) => (
                          <kbd
                            key={kIdx}
                            className="rounded-[3px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--pom-ink-strong)] shadow-[inset_0_-1px_0_rgba(0,0,0,0.45)]"
                          >
                            {k}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-2.5 text-right">
          <button
            type="button"
            onClick={onClose}
            className="pom-primary h-[30px] px-4 text-xs"
          >
            닫기
          </button>
        </div>
      </div>
    </Modal>
  );
}
