import { useRef, useState } from 'react';

export function useReferenceEditor() {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  function show() {
    setOpen(true);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ block: 'nearest' });
      formRef.current?.querySelector<HTMLElement>('input:not(:disabled):not([readonly]), select:not(:disabled), textarea:not(:disabled)')?.focus({ preventScroll: true });
    });
  }

  return { open, formRef, show, close: () => setOpen(false) };
}
