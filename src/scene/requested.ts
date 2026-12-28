/** `?renderer=webgl` forces WebGL2, `?renderer=2d` the plain editor (for testing and support). */
export const requestedRenderer = () =>
  new URLSearchParams(window.location.search).get("renderer");
