import { useRef, useEffect } from 'react';

export function useClickOutside(shouldExecute = false, handler: () => void) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!shouldExecute) {
      return;
    }
    function handleEvent(event: Event) {
      const node = event.target as any;
      if (
        ref?.current &&
        (ref.current === node || (node instanceof Node && ref.current.contains(node)))
      ) {
        return;
      }
      handler();
    }
    document.addEventListener('pointerdown', handleEvent);
    window.addEventListener('blur', handleEvent);
    return () => {
      document.removeEventListener('pointerdown', handleEvent);
      window.removeEventListener('blur', handleEvent);
    };
  }, [shouldExecute, handler]);

  return ref;
}
