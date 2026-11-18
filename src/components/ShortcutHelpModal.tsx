import { useEffect } from "react";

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
    title: "탐색 & 선택",
    items: [
      { keys: ["←", "→"], desc: "이전 / 다음 사진 선택 (필름스트립 스크롤)" },
      { keys: ["⇧", "← / →"], desc: "선택 범위 확장 (연속 선택)" },
      { keys: ["⌘ / Ctrl", "A"], desc: "보이는 사진 전체 선택" },
      { keys: ["Space"], desc: "퀵뷰 크게 보기 (누르고 있으면 열림)" },
      { keys: ["Esc"], desc: "선택 해제 / 팝업 닫기" },
    ],
  },
  {
    title: "배치 & 편집",
    items: [
      { keys: ["지도 클릭"], desc: "선택한 사진(들) 해당 위치에 일괄 배치" },
      { keys: ["필름 드래그"], desc: "필름스트립에서 지도로 끌어다 놓아 바로 배치" },
      { keys: ["핀 드래그"], desc: "촬영 방향(화각 쐐기) 회전 설정" },
      { keys: ["⌘⇧C", "Ctrl+Shift+C"], desc: "선택 사진의 GPS 좌표 복사" },
      { keys: ["⌘⇧V", "Ctrl+Shift+V"], desc: "선택 사진들에 좌표 붙여넣기" },
      { keys: ["⌫", "Delete"], desc: "선택 사진 위치 지우기 (세션)" },
      { keys: ["우클릭"], desc: "사진 메뉴 (위치 이동, 복사, 지우기, Finder)" },
    ],
  },
  {
    title: "저장 & 실행 취소",
    items: [
      { keys: ["⌘Z", "Ctrl+Z"], desc: "실행 취소 (Undo)" },
      { keys: ["⇧⌘Z", "Ctrl+Shift+Z", "Ctrl+Y"], desc: "다시 실행 (Redo)" },
      { keys: ["⌘S", "Ctrl+S"], desc: "변경된 GPS 파일에 저장" },
      { keys: ["?"], desc: "단축키 안내 열기 / 닫기" },
    ],
  },
];

export function ShortcutHelpModal({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        className="pom-fade-up max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-[var(--pom-line)] bg-white/95 p-6 shadow-[var(--pom-shadow)] backdrop-blur-md"
      >
        <div className="flex items-center justify-between border-b border-[var(--pom-line)] pb-3">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--pom-accent-soft)] text-xs font-bold text-[var(--pom-accent-strong)]">
              ?
            </span>
            <h2
              id="shortcut-help-title"
              className="text-base font-semibold text-[var(--pom-ink)]"
            >
              단축키 안내
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-full text-sm text-[var(--pom-muted)] hover:bg-[var(--pom-accent-soft)] hover:text-[var(--pom-ink)]"
            title="닫기 (Esc)"
            aria-label="닫기"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 space-y-5 text-xs">
          {SECTIONS.map((sec) => (
            <div key={sec.title}>
              <h3 className="mb-2 font-semibold text-[var(--pom-muted)]">
                {sec.title}
              </h3>
              <div className="space-y-1.5">
                {sec.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 hover:bg-[var(--pom-bg)]"
                  >
                    <span className="text-[var(--pom-ink)]">{item.desc}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k, kIdx) => (
                        <kbd
                          key={kIdx}
                          className="rounded-lg border border-[var(--pom-line)] bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--pom-ink)] shadow-sm"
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

        <div className="mt-5 border-t border-[var(--pom-line)] pt-3 text-right">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--pom-line)] bg-white px-4 py-1.5 text-xs font-medium text-[var(--pom-ink)] shadow-sm hover:bg-[var(--pom-accent-soft)]"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
