import { useEffect, useRef, useState, type ReactNode } from "react";

export function MotionLayer({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(visible);
  const saved = useRef(children);
  if (visible) saved.current = children;
  useEffect(() => {
    if (visible) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), 180);
    return () => clearTimeout(timer);
  }, [visible]);
  return mounted ? (
    <div className={"motion-layer" + (visible ? "" : " leaving")}>
      {saved.current}
    </div>
  ) : null;
}
