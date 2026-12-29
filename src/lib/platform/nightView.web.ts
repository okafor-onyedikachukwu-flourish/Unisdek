/**
 * Night view for the browser's camera, like a phone's night mode.
 *
 * In a dark room a webcam's picture is mostly grain on black. Brightening it evenly only makes
 * brighter grain. Instead, the graphics chip (WebGL 2) keeps a running average of recent frames,
 * which cancels the grain wherever the picture holds still (where it moves, the new frame wins,
 * so nothing smears), and then lifts the dark tones much more than the bright ones, so a window
 * in the picture doesn't turn into a white blob. The result is drawn over the camera's video.
 *
 * Photos taken in the dark come from the same averaged frames, lifted evenly (not with the curve),
 * so the sheet reader still sees true light and dark.
 */

const VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

/** Running average: keeps the old picture where nothing moved, takes the new frame where it did. */
const AVERAGE = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D frame;
uniform sampler2D previous;
uniform float keep;
out vec4 colour;
void main() {
  vec3 now = texture(frame, uv).rgb;
  vec3 before = texture(previous, uv).rgb;
  // Movement is a change in brightness well beyond the grain (grain alone stays below 0.08).
  float change = abs(dot(now - before, vec3(0.299, 0.587, 0.114)));
  float moved = smoothstep(0.08, 0.2, change);
  colour = vec4(mix(now, before, keep * (1.0 - moved)), 1.0);
}`;

/** Lifts dark tones: curve 1 - e^(-g x), scaled so white stays white. In photo mode, an even lift. */
const SHOW = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D picture;
uniform vec2 texel;
uniform float curve;
uniform float gain;
uniform bool photo;
uniform bool flip;
out vec4 colour;
void main() {
  vec2 at = flip ? vec2(uv.x, 1.0 - uv.y) : uv;
  // A light 3 × 3 smoothing (centre counts double) takes out the grain the averaging leaves.
  vec3 x = texture(picture, at).rgb * 2.0;
  for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++)
      if (dx != 0 || dy != 0) x += texture(picture, at + vec2(dx, dy) * texel).rgb;
  x /= 10.0;
  vec3 y = photo ? min(x * gain, 1.0) : (curve < 0.01 ? x : (1.0 - exp(-curve * x)) / (1.0 - exp(-curve)));
  colour = vec4(y, 1.0);
}`;

/** Most pixels worked on: dark pictures have no finer detail than this, and older laptops keep up. */
const MOST_SIDE = 1920;

type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer };

export type NightView = {
  /** How strongly dark tones are lifted (0 = not at all) and how much of the past is kept. */
  set(curve: number, keep: number): void;
  /** False once the camera's picture has changed shape (then start a new night view). */
  fits(): boolean;
  /** A photo from the averaged frames, lifted evenly by `gain`, as a 2D canvas. */
  photo(gain: number): HTMLCanvasElement | null;
  stop(): void;
};

function compile(gl: WebGL2RenderingContext, fragment: string): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'p');
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/** Starts the night view over this video, or returns null if the browser has no WebGL 2. */
export function startNightView(video: HTMLVideoElement): NightView | null {
  const parent = video.parentElement;
  if (!parent || !video.videoWidth) return null;
  const scale = Math.min(1, MOST_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const W = Math.round(video.videoWidth * scale);
  const H = Math.round(video.videoHeight * scale);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  // Laid exactly over the video (same box, same cropping); never mirrored, like the photo.
  Object.assign(canvas.style, {
    position: 'absolute',
    objectFit: getComputedStyle(video).objectFit || 'cover',
    pointerEvents: 'none',
  });
  const place = () => {
    const s = canvas.style;
    const left = `${video.offsetLeft}px`;
    const top = `${video.offsetTop}px`;
    const width = `${video.offsetWidth}px`;
    const height = `${video.offsetHeight}px`;
    if (s.left !== left) s.left = left;
    if (s.top !== top) s.top = top;
    if (s.width !== width) s.width = width;
    if (s.height !== height) s.height = height;
  };
  place();
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false });
  if (!gl) return null;
  // Averaging needs more than 8 bits (dark values are 3, 4, 5 …); without float targets, lift only.
  const floats = !!gl.getExtension('EXT_color_buffer_float');
  canvas.dataset.night = floats ? 'average' : 'lift';
  const average = compile(gl, AVERAGE);
  const show = compile(gl, SHOW);
  if (!average || !show) return null;

  const triangle = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = (w: number, h: number, float: boolean) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  };
  const target = (float: boolean): Target => {
    const t = texture(W, H, float);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { texture: t, buffer };
  };
  const camera = texture(1, 1, false); // refilled from the video, at its own size, every frame
  const sums = floats ? [target(true), target(true)] : null;
  let latest = 0;
  let curve = 0;
  let keep = 0;
  let fresh = true;

  const draw = (program: WebGLProgram, into: WebGLFramebuffer | null, set: () => void) => {
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.viewport(0, 0, W, H);
    set();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const bind = (unit: number, t: WebGLTexture, program: WebGLProgram, name: string) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  };
  /** What the picture is now: the running average, or the camera frame without float targets. */
  const current = () => (sums ? sums[latest].texture : camera);

  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const step = () => {
    place();
    gl.bindTexture(gl.TEXTURE_2D, camera);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    if (sums) {
      const next = 1 - latest;
      draw(average, sums[next].buffer, () => {
        bind(0, camera, average, 'frame');
        bind(1, sums[latest].texture, average, 'previous');
        gl.uniform1f(gl.getUniformLocation(average, 'keep'), fresh ? 0 : keep);
      });
      latest = next;
      fresh = false;
    }
    draw(show, null, () => {
      bind(0, current(), show, 'picture');
      gl.uniform1f(gl.getUniformLocation(show, 'curve'), curve);
      gl.uniform1f(gl.getUniformLocation(show, 'gain'), 1);
      gl.uniform1i(gl.getUniformLocation(show, 'photo'), 0);
      gl.uniform2f(gl.getUniformLocation(show, 'texel'), 1 / W, 1 / H);
      gl.uniform1i(gl.getUniformLocation(show, 'flip'), 0);
    });
  };

  let running = true;
  const frameCallback = (video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number;
  }).requestVideoFrameCallback?.bind(video);
  const loop = () => {
    if (!running) return;
    if (video.videoWidth && !video.paused) step();
    if (frameCallback) frameCallback(loop);
    else requestAnimationFrame(loop);
  };
  parent.appendChild(canvas);
  loop();

  return {
    set(nextCurve, nextKeep) {
      curve = nextCurve;
      keep = nextKeep;
    },
    fits() {
      return running && Math.abs(video.videoWidth / video.videoHeight - W / H) < 0.01;
    },
    photo(gain) {
      if (!running) return null;
      // Draw the averaged picture, lifted evenly, into an 8-bit target and read it back upright.
      const out = target(false);
      draw(show, out.buffer, () => {
        bind(0, current(), show, 'picture');
        gl.uniform1f(gl.getUniformLocation(show, 'curve'), 0);
        gl.uniform1f(gl.getUniformLocation(show, 'gain'), gain);
        gl.uniform1i(gl.getUniformLocation(show, 'photo'), 1);
        gl.uniform2f(gl.getUniformLocation(show, 'texel'), 1 / W, 1 / H);
        gl.uniform1i(gl.getUniformLocation(show, 'flip'), 1);
      });
      const pixels = new Uint8ClampedArray(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.deleteFramebuffer(out.buffer);
      gl.deleteTexture(out.texture);
      const image = document.createElement('canvas');
      image.width = W;
      image.height = H;
      image.getContext('2d')?.putImageData(new ImageData(pixels, W, H), 0, 0);
      return image;
    },
    stop() {
      running = false;
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
