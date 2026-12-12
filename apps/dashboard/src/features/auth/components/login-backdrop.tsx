import { useEffect, useState } from "react";

/**
 * The sign-in page's background: three large, very soft blue and graphite washes that drift on
 * slow loops (transform only, no blur filter, so typing never waits on paint). They pause
 * while the tab is hidden and stay still under reduced motion.
 */
export function LoginBackdrop() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return (
    <div
      aria-hidden
      data-paused={hidden || undefined}
      className="login-backdrop pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <span className="login-wash [--wash:rgb(63_116_221/0.14)] top-[-30vmax] left-[-20vmax] animate-[login-drift-a_34s_ease-in-out_infinite_alternate]" />
      <span className="login-wash [--wash:rgb(188_212_255/0.32)] right-[-25vmax] bottom-[-35vmax] animate-[login-drift-b_40s_ease-in-out_infinite_alternate]" />
      <span className="login-wash [--wash:rgb(29_34_48/0.06)] top-[20vh] right-[-30vmax] animate-[login-drift-c_28s_ease-in-out_infinite_alternate]" />
    </div>
  );
}
