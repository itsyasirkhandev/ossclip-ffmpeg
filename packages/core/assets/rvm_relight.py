#!/usr/bin/env python3
"""
Local RVM Tier 1 Pro virtual studio relighting pass for clipyk.

Uses RobustVideoMatting (rvm_mobilenetv3_fp32.onnx) for temporal foreground/background
separation, combined with:
  - adaptive per-channel black-point dehazing & multi-scale micro-contrast
  - RVM-tracked analytic 3D head/torso dome + shape-from-shading relief
  - subtle local specular catchlights on lit facial highlights
  - tight directional silhouette rim lighting
  - physically-motivated multiplicative practical background lighting

Presets: golden-hour | two-tone | studio-portrait
"""

import argparse
import os
import subprocess
import sys
import tempfile

import cv2
import numpy as np
import onnxruntime as ort


def srgb_to_linear(img: np.ndarray) -> np.ndarray:
    return np.power(np.clip(img, 0.0, 1.0), 2.2, dtype=np.float32)


def linear_to_srgb(img: np.ndarray) -> np.ndarray:
    return np.power(np.clip(img, 0.0, 1.0), 1.0 / 2.2, dtype=np.float32)


def shift_img(arr: np.ndarray, dx: float, dy: float) -> np.ndarray:
    mat = np.float32([[1, 0, dx], [0, 1, dy]])
    return cv2.warpAffine(arr, mat, (arr.shape[1], arr.shape[0]), borderMode=cv2.BORDER_REPLICATE)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / max(1e-6, e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def make_radial(h: int, w: int, cx: float, cy: float, rx: float, ry: float) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx = (xx / w - cx) / max(1e-4, rx)
    dy = (yy / h - cy) / max(1e-4, ry)
    return np.exp(-0.5 * (dx * dx + dy * dy))


def make_sunbeams(h: int, w: int) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = xx / w
    ny = yy / h
    v = (1.0 - nx) * 0.78 - ny * 0.62
    dist = np.sqrt((1.08 - nx) ** 2 + (ny + 0.05) ** 2)
    falloff = np.exp(-dist * 1.60)
    rays = 0.65 + 0.22 * np.sin(v * 14.0 + 0.4) + 0.13 * np.sin(v * 27.0 - 0.7)
    beams = np.clip(rays * falloff, 0.0, 1.0)
    return cv2.GaussianBlur(beams, (0, 0), 12.0)


def adaptive_dehaze_albedo(
    lin: np.ndarray,
    pha: np.ndarray,
    black_ema: np.ndarray | None,
) -> tuple[np.ndarray, np.ndarray]:
    fg_mask = pha > 0.6
    if np.count_nonzero(fg_mask) > 500:
        p2 = np.percentile(lin[fg_mask], 2, axis=0).astype(np.float32)
    else:
        p2 = np.percentile(lin.reshape(-1, 3), 2, axis=0).astype(np.float32)

    veil = np.clip(p2 - 0.006, 0.0, 0.14) * 0.90
    black_ema = veil if black_ema is None else (0.80 * black_ema + 0.20 * veil)

    x = np.clip(
        (lin - black_ema[None, None, :]) / np.maximum(0.5, 1.0 - black_ema[None, None, :]),
        0.0,
        1.0,
    )
    wb = np.array([0.84, 0.98, 0.96], dtype=np.float32)
    x = np.clip(x * wb, 0.0, 1.0)
    x = np.power(np.clip(x, 1e-5, 1.0), 1.48, dtype=np.float32) * 0.68

    luma = 0.299 * x[..., 0] + 0.587 * x[..., 1] + 0.114 * x[..., 2]
    blur_fine = cv2.GaussianBlur(luma, (0, 0), 1.3)
    blur_mid = cv2.GaussianBlur(luma, (0, 0), 14.0)
    luma_enh = np.clip(luma + 0.48 * (luma - blur_fine) + 0.14 * (luma - blur_mid), 1e-5, 1.0)
    ratio = np.clip(luma_enh / np.maximum(luma, 1e-4), 0.55, 1.65)
    x = np.clip(x * ratio[..., None], 0.0, 1.0)
    return x, black_ema


def estimate_subject_dome_normals(
    albedo: np.ndarray,
    pha: np.ndarray,
    box_ema: np.ndarray | None,
) -> tuple[np.ndarray, np.ndarray]:
    h, w = pha.shape
    ys, xs = np.nonzero(pha > 0.5)
    if len(xs) > 200:
        cx = float(np.mean(xs)) / w
        y_top = float(np.percentile(ys, 5)) / h
        y_bot = float(np.percentile(ys, 95)) / h
        cy = y_top + 0.34 * (y_bot - y_top)
        rx = max(0.16, float(np.percentile(xs, 92) - np.percentile(xs, 8)) / (2.0 * w))
        ry = max(0.22, (y_bot - y_top) * 0.52)
    else:
        cx, cy, rx, ry = 0.50, 0.42, 0.24, 0.34

    box = np.array([cx, cy, rx, ry], dtype=np.float32)
    box_ema = box if box_ema is None else (0.82 * box_ema + 0.18 * box)
    cx, cy, rx, ry = box_ema

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx = np.clip((xx / w - cx) / max(0.12, rx * 0.85), -1.0, 1.0)
    dy = np.clip((yy / h - cy) / max(0.15, ry * 0.95), -1.0, 1.0)
    nx_dome = dx * 0.82
    ny_dome = dy * 0.52

    luma = (0.299 * albedo[..., 0] + 0.587 * albedo[..., 1] + 0.114 * albedo[..., 2]).astype(np.float32)
    luma_s = cv2.GaussianBlur(luma, (0, 0), 4.5)
    gx = cv2.Sobel(luma_s, cv2.CV_32F, 1, 0, ksize=5) / 16.0
    gy = cv2.Sobel(luma_s, cv2.CV_32F, 0, 1, ksize=5) / 16.0
    nx_sfs = -np.tanh(gx * 4.0) * 0.34
    ny_sfs = -np.tanh(gy * 4.0) * 0.34

    nx = np.clip(nx_dome + nx_sfs, -0.94, 0.94)
    ny = np.clip(ny_dome + ny_sfs, -0.94, 0.94)
    nz = np.sqrt(np.clip(1.0 - nx * nx - ny * ny, 0.14, 1.0)).astype(np.float32)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    return np.stack([nx / norm, ny / norm, nz / norm], axis=-1), box_ema


def crisp_hair_rim(pha: np.ndarray, dx: float, dy: float, blur_sigma: float = 0.9) -> np.ndarray:
    edge = np.clip(pha - shift_img(pha, dx, dy), 0.0, 1.0)
    edge = cv2.GaussianBlur(edge, (0, 0), blur_sigma)
    return edge * smoothstep(0.16, 0.65, pha)


def extract_specular_map(albedo: np.ndarray) -> np.ndarray:
    luma = 0.299 * albedo[..., 0] + 0.587 * albedo[..., 1] + 0.114 * albedo[..., 2]
    local_avg = cv2.GaussianBlur(luma, (0, 0), 20.0)
    rel_peak = np.clip(luma - local_avg * 0.96, 0.0, 1.0)
    abs_gate = smoothstep(0.06, 0.24, luma)
    return cv2.GaussianBlur(smoothstep(0.012, 0.11, rel_peak) * abs_gate, (0, 0), 1.4)


def shade_dome_light(
    normals: np.ndarray,
    light_dir: tuple[float, float, float],
    color: tuple[float, float, float],
    strength: float,
    wrap: float = 0.22,
) -> np.ndarray:
    L = np.array(light_dir, dtype=np.float32)
    L = L / (np.linalg.norm(L) + 1e-6)
    ndotl = normals[..., 0] * L[0] + normals[..., 1] * L[1] + normals[..., 2] * L[2]
    w = np.clip((ndotl + wrap) / (1.0 + wrap), 0.0, 1.0)
    return (w * strength)[..., None] * np.array(color, dtype=np.float32)


def relight_frame(
    raw_rgb: np.ndarray,
    albedo: np.ndarray,
    pha: np.ndarray,
    normals: np.ndarray,
    box_ema: np.ndarray,
    preset: str,
    intensity: float,
    background_dim: float,
    rim_strength: float,
    sunbeams: np.ndarray,
    vig: np.ndarray,
) -> np.ndarray:
    h, w = albedo.shape[:2]
    cx, cy, rx, ry = box_ema
    spec_map = extract_specular_map(albedo)
    bg_a = cv2.GaussianBlur(albedo, (0, 0), 0.6)
    right_side = smoothstep(-0.05, 0.45, normals[..., 0])
    left_side = smoothstep(-0.05, 0.45, -normals[..., 0])

    # Scale rim & background dim relative to calibrated defaults (~0.75..0.85)
    rim_scale = float(np.clip(rim_strength / 0.80, 0.0, 1.5))
    dim_t = float(np.clip(background_dim, 0.0, 1.0))

    if preset == "golden-hour":
        bg_base = bg_a * np.array([0.82, 0.64, 0.42], dtype=np.float32)
        bg_sun = bg_a * sunbeams[..., None] * np.array([1.35, 1.02, 0.50], dtype=np.float32)
        bg_glow = sunbeams[..., None] * np.array([0.040, 0.026, 0.008], dtype=np.float32)
        bg_relit = (bg_base + bg_sun + bg_glow) * (0.62 + 0.38 * vig[..., None])

        ambient = np.array([0.24, 0.24, 0.25], dtype=np.float32)
        key = shade_dome_light(normals, (0.80, -0.35, 0.48), (1.28, 1.02, 0.68), strength=1.02, wrap=0.22)
        fill = shade_dome_light(normals, (-0.80, 0.10, 0.59), (0.36, 0.40, 0.44), strength=0.24, wrap=0.35)
        spec_glint = (spec_map * (0.30 + 0.70 * right_side))[..., None] * np.array([0.14, 0.10, 0.05], dtype=np.float32)
        rim_sharp = crisp_hair_rim(pha, -3.0, 1.8, blur_sigma=0.95) * (0.35 + 0.65 * right_side)
        rim = rim_sharp[..., None] * np.array([1.35, 1.02, 0.54], dtype=np.float32) * (0.46 * rim_scale)
        fg = albedo * (ambient + key + fill) + spec_glint + rim

    elif preset == "two-tone":
        bg_base = bg_a * np.array([0.065, 0.115, 0.155], dtype=np.float32)
        left_wash = make_radial(h, w, 0.12, 0.48, 0.42, 0.62)[..., None]
        red_lamp = make_radial(h, w, min(0.68, cx + rx * 0.56), cy + 0.06, 0.13, 0.20)[..., None]
        red_core = make_radial(h, w, min(0.64, cx + rx * 0.45), cy + 0.04, 0.06, 0.11)[..., None]
        bg_relit = (
            bg_base
            + bg_a * left_wash * np.array([0.04, 0.14, 0.22], dtype=np.float32)
            + bg_a * red_lamp * np.array([0.62, 0.05, 0.10], dtype=np.float32)
            + red_core * np.array([0.14, 0.012, 0.015], dtype=np.float32)
        ) * (0.45 + 0.55 * vig[..., None])

        ambient = np.array([0.14, 0.18, 0.22], dtype=np.float32)
        cyan_l = shade_dome_light(normals, (-0.88, -0.08, 0.46), (0.20, 0.78, 0.98), strength=0.82, wrap=0.18)
        red_r = shade_dome_light(normals, (0.88, -0.12, 0.45), (1.32, 0.14, 0.22), strength=0.88, wrap=0.14)
        face_spot = make_radial(h, w, cx, cy, rx * 0.58, ry * 0.58)[..., None] * np.array([0.20, 0.18, 0.22], dtype=np.float32)
        spec_glint = (
            (spec_map * left_side)[..., None] * np.array([0.04, 0.14, 0.17], dtype=np.float32)
            + (spec_map * right_side)[..., None] * np.array([0.16, 0.035, 0.035], dtype=np.float32)
        )
        rim_r = crisp_hair_rim(pha, -3.2, 1.0, blur_sigma=1.0) * (0.35 + 0.65 * right_side)
        rim_l = crisp_hair_rim(pha, 3.0, 1.0, blur_sigma=1.1) * (0.30 + 0.70 * left_side)
        rim = (
            rim_r[..., None] * np.array([1.55, 0.18, 0.16], dtype=np.float32) * (0.48 * rim_scale)
            + rim_l[..., None] * np.array([0.16, 0.78, 0.96], dtype=np.float32) * (0.34 * rim_scale)
        )
        chest_falloff = np.clip(
            0.46 + 0.54 * make_radial(h, w, cx, cy - 0.02, rx * 0.96, ry * 0.92),
            0.42,
            1.02,
        )[..., None]
        fg = (albedo * (ambient + cyan_l + red_r + face_spot) + spec_glint) * chest_falloff + rim

    else:  # studio-portrait
        bg_base = bg_a * np.array([0.070, 0.052, 0.088], dtype=np.float32)
        violet_halo = make_radial(h, w, cx - 0.05, cy - 0.06, 0.22, 0.24)[..., None]
        violet_core = make_radial(h, w, cx - 0.07, cy - 0.08, 0.12, 0.13)[..., None]
        bg_relit = (
            bg_base
            + bg_a * violet_halo * np.array([0.38, 0.10, 1.65], dtype=np.float32)
            + violet_core * np.array([0.075, 0.012, 0.28], dtype=np.float32)
        ) * (0.40 + 0.60 * vig[..., None])

        ambient = np.array([0.16, 0.15, 0.18], dtype=np.float32)
        beauty_key = shade_dome_light(normals, (0.24, -0.42, 0.87), (1.14, 0.96, 0.84), strength=0.92, wrap=0.26)
        violet_back = shade_dome_light(normals, (-0.88, -0.25, 0.40), (0.36, 0.12, 1.18), strength=0.30, wrap=0.16)
        softbox_pool = (0.50 + 0.62 * make_radial(h, w, cx, cy, rx * 0.92, ry * 0.86))[..., None]
        spec_glint = spec_map[..., None] * np.array([0.11, 0.095, 0.080], dtype=np.float32)
        rim_r = crisp_hair_rim(pha, -2.8, 1.8, blur_sigma=0.85) * (0.25 + 0.75 * right_side)
        rim_l = crisp_hair_rim(pha, 2.8, 1.8, blur_sigma=0.95) * (0.25 + 0.75 * left_side)
        rim = (
            rim_r[..., None] * np.array([1.45, 1.28, 1.04], dtype=np.float32) * (0.44 * rim_scale)
            + rim_l[..., None] * np.array([0.48, 0.24, 1.35], dtype=np.float32) * (0.30 * rim_scale)
        )
        fg = (albedo * (ambient + beauty_key + violet_back) * softbox_pool) + spec_glint + rim

    # Allow user to dial background dimming smoothly between dehazed room and darkened studio room
    bg = bg_a * (1.0 - dim_t) + bg_relit * dim_t

    alpha = np.clip(pha, 0.0, 1.0)[..., None]
    comp = np.clip(fg * alpha + bg * (1.0 - alpha), 0.0, None)
    comp = comp / (1.0 + 0.22 * comp)
    relit_srgb = linear_to_srgb(comp)

    t = float(np.clip(intensity, 0.0, 1.0))
    if t >= 0.999:
        return relit_srgb
    return raw_rgb * (1.0 - t) + relit_srgb * t


def main() -> int:
    parser = argparse.ArgumentParser(description="Local RVM Tier 1 Pro studio relighting")
    parser.add_argument("--input", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--preset", required=True, choices=["golden-hour", "two-tone", "studio-portrait"])
    parser.add_argument("--intensity", type=float, default=1.0)
    parser.add_argument("--background-dim", type=float, default=0.8)
    parser.add_argument("--rim-strength", type=float, default=0.8)
    parser.add_argument("--dsr", type=float, default=0.4)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()

    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        print(f"error: could not open input video: {args.input}", file=sys.stderr)
        return 1

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if width <= 0 or height <= 0:
        print("error: invalid video dimensions", file=sys.stderr)
        return 1

    # Ensure even output dimensions for yuv420p H.264
    out_w = width - (width % 2)
    out_h = height - (height % 2)

    rvm_sess = ort.InferenceSession(args.model, providers=["CPUExecutionProvider"])
    sunbeams = make_sunbeams(out_h, out_w)
    vig = make_radial(out_h, out_w, 0.5, 0.45, 0.68, 0.68)

    rec = [np.zeros((1, 1, 1, 1), dtype=np.float32) for _ in range(4)]
    dsr = np.array([args.dsr], dtype=np.float32)
    black_ema = None
    box_ema = None

    with tempfile.TemporaryDirectory() as tmpdir:
        silent_mp4 = os.path.join(tmpdir, "relit_silent.mp4")
        proc = subprocess.Popen(
            [
                args.ffmpeg, "-y", "-loglevel", "error",
                "-f", "rawvideo", "-vcodec", "rawvideo",
                "-pix_fmt", "bgr24", "-s", f"{out_w}x{out_h}", "-r", f"{fps:.6f}",
                "-i", "-",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                silent_mp4,
            ],
            stdin=subprocess.PIPE,
        )
        assert proc.stdin is not None

        while True:
            ok, frame_bgr = cap.read()
            if not ok:
                break
            if frame_bgr.shape[1] != out_w or frame_bgr.shape[0] != out_h:
                frame_bgr = frame_bgr[:out_h, :out_w]

            raw_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            src = np.transpose(raw_rgb, (2, 0, 1))[None, ...]
            _, pha_out, rec[0], rec[1], rec[2], rec[3] = rvm_sess.run(
                None,
                {
                    "src": src,
                    "r1i": rec[0],
                    "r2i": rec[1],
                    "r3i": rec[2],
                    "r4i": rec[3],
                    "downsample_ratio": dsr,
                },
            )
            pha = np.clip(pha_out[0, 0], 0.0, 1.0)
            lin = srgb_to_linear(raw_rgb)
            albedo, black_ema = adaptive_dehaze_albedo(lin, pha, black_ema)
            normals, box_ema = estimate_subject_dome_normals(albedo, pha, box_ema)
            out_rgb = relight_frame(
                raw_rgb=raw_rgb,
                albedo=albedo,
                pha=pha,
                normals=normals,
                box_ema=box_ema,
                preset=args.preset,
                intensity=args.intensity,
                background_dim=args.background_dim,
                rim_strength=args.rim_strength,
                sunbeams=sunbeams,
                vig=vig,
            )
            out_bgr = cv2.cvtColor((np.clip(out_rgb, 0.0, 1.0) * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR)
            proc.stdin.write(out_bgr.tobytes())

        cap.release()
        proc.stdin.close()
        rc = proc.wait()
        if rc != 0:
            return rc

        # Remux original audio stream if present
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        subprocess.run(
            [
                args.ffmpeg, "-y", "-loglevel", "error",
                "-i", silent_mp4,
                "-i", args.input,
                "-map", "0:v:0",
                "-map", "1:a?",
                "-c:v", "copy",
                "-c:a", "copy",
                "-movflags", "+faststart",
                "-shortest",
                args.out,
            ],
            check=True,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
