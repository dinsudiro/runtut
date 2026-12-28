import { useLayoutEffect, useRef, useState } from 'react';

export function useReferenceEditor() {
  const [open, setOpen] = useState(false);
  const [focusRequest, requestFocus] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  function show() {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
    requestFocus(request => request + 1);
  }

  useLayoutEffect(() => {
    if (!open) return;
    formRef.current?.scrollIntoView({ block: 'nearest' });
    formRef.current?.querySelector<HTMLElement>('input:not(:disabled):not([readonly]), select:not(:disabled), textarea:not(:disabled)')?.focus({ preventScroll: true });
  }, [open, focusRequest]);

  function close(saved = false) {
    setOpen(false);
    requestAnimationFrame(() => {
      const previous = opener.current;
      if (!saved && previous?.isConnected) previous.focus();
      else addButtonRef.current?.focus();
    });
  }

  return { open, formRef, addButtonRef, show, close };
}
