let until = 0;

/** Shadows are redrawn only for a moment after something moved, not on every frame of running water. */
export const touchShadows = (ms = 1500) => {
  until = Math.max(until, performance.now() + ms);
};
export const shadowsMoving = () => performance.now() < until;
