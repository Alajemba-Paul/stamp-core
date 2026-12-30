import { bind, play, start } from "@anaarsonist/ruido";

let bound = false;

export function initRuido() {
  if (typeof window === "undefined" || bound) return;
  try {
    bind();
    bound = true;
  } catch {
    // silent — ruido is progressive enhancement
  }
}

export function playTap() {
  try {
    play("tap");
  } catch {}
}

export function playSuccess() {
  try {
    play("success", { emphasis: "soft" });
  } catch {}
}

export function playError() {
  try {
    play("error");
  } catch {}
}

export function startLoading() {
  try {
    return start("loading");
  } catch {
    return { release: () => {} };
  }
}
