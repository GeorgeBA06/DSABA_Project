import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './full-text.css';

export function FullText({ text, children }: { text: string; children: ReactNode }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const close = () => setPosition(undefined);
  function show() {
    const box = anchor.current?.getBoundingClientRect();
    if (box)
      setPosition({
        left: Math.max(8, Math.min(box.left, window.innerWidth - 328)),
        top: box.top - 8,
      });
  }
  useEffect(() => {
    if (!position) return;
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [position]);
  return (
    <span
      ref={anchor}
      className="full-text"
      tabIndex={typeof children === 'string' ? 0 : undefined}
      aria-describedby={position ? id : undefined}
      onFocus={show}
      onBlur={close}
      onMouseEnter={show}
      onMouseLeave={close}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      {children}
      {position &&
        createPortal(
          <span role="tooltip" id={id} className="full-text-tooltip" style={position}>
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}
