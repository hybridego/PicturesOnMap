import { useLayoutEffect, useRef, type ReactNode } from "react";

type Props = {
  labelledBy: string;
  onDismiss?: () => void;
  children: ReactNode;
};

/** Native modal focus containment, background inertness and focus restoration. */
export function Modal({ labelledBy, onDismiss, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      className="fixed inset-0 m-auto h-full max-h-none w-full max-w-none bg-transparent p-4 text-[var(--pom-ink)] backdrop:bg-black/65 open:grid open:place-items-center"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss?.();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss?.();
      }}
    >
      {children}
    </dialog>
  );
}
