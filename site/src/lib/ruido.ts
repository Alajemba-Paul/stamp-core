/** Progressive-enhancement sound. Never blocks the build or the UI. */

type Release = { release: () => void };

let ready = false;

export function initRuido() {
  if (typeof window === "undefined" || ready) return;
  ready = true;
  // Dynamic import so a missing or incompatible package never fails tsc / vite build.
  void import("@anaarsonist/ruido")
    .then((m) => {
      try {
        m.bind?.();
      } catch {
        /* ignore */
      }
    })
    .catch(() => {
      /* optional dep */
    });
}

export function playTap() {
  void import("@anaarsonist/ruido")
    .then((m) => {
      try {
        m.play?.("tap");
      } catch {
        /* ignore */
      }
    })
    .catch(() => {});
}

export function playSuccess() {
  void import("@anaarsonist/ruido")
    .then((m) => {
      try {
        m.play?.("success", { emphasis: "soft" });
      } catch {
        /* ignore */
      }
    })
    .catch(() => {});
}

export function playError() {
  void import("@anaarsonist/ruido")
    .then((m) => {
      try {
        m.play?.("error");
      } catch {
        /* ignore */
      }
    })
    .catch(() => {});
}

export function startLoading(): Release {
  return { release: () => {} };
}
