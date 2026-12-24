#!/usr/bin/env python3
"""
Fast local CPU Robust Video Matting (RVM MobileNetV3 ONNX) alpha matte generator.
Generates a grayscale H.264 matte.mp4 aligned 1:1 with the input video timeline
(or kept EDL segments) for clipyk's `behind-speaker` layout.
"""
import argparse
import json
import os
import subprocess
import sys
import cv2
import numpy as np
import onnxruntime as ort


def build_session(model_path: str) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.intra_op_num_threads = max(1, os.cpu_count() or 2)
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(model_path, sess_options=opts, providers=["CPUExecutionProvider"])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--width", type=int, default=960)
    parser.add_argument("--height", type=int, default=540)
    parser.add_argument("--dsr", type=float, default=0.5)
    parser.add_argument("--fps", type=str, default="30")
    parser.add_argument("--ffmpeg", type=str, default="ffmpeg")
    parser.add_argument("--windows", type=str, default="")
    args = parser.parse_args()

    windows = []
    if args.windows:
        windows = json.loads(args.windows)

    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        print(f"error: failed to open {args.input}", file=sys.stderr)
        return 1

    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    out_w = (args.width // 2) * 2
    out_h = (args.height // 2) * 2

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    cmd = [
        args.ffmpeg, "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "gray",
        "-s", f"{out_w}x{out_h}", "-r", args.fps, "-i", "-",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
        "-color_range", "pc", "-pix_fmt", "yuv420p",
        args.out,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    sess = build_session(args.model)
    dsr = np.array([args.dsr], dtype=np.float32)

    def zero_rec():
        return [np.zeros((1, 1, 1, 1), dtype=np.float32) for _ in range(4)]

    rec = zero_rec()
    was_active = False
    black_frame = np.zeros((out_h, out_w), dtype=np.uint8).tobytes()

    idx = 0
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            t_sec = idx / src_fps
            active = True
            if windows:
                active = any(w[0] - 0.15 <= t_sec <= w[1] + 0.15 for w in windows)
            if not active:
                proc.stdin.write(black_frame)
                if was_active:
                    rec = zero_rec()
                    was_active = False
                idx += 1
                continue

            if not was_active:
                rec = zero_rec()
                was_active = True

            rgb = cv2.cvtColor(cv2.resize(frame, (out_w, out_h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
            src = np.transpose(rgb.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
            pha, r1, r2, r3, r4 = sess.run(
                ["pha", "r1o", "r2o", "r3o", "r4o"],
                {
                    "src": src,
                    "r1i": rec[0],
                    "r2i": rec[1],
                    "r3i": rec[2],
                    "r4i": rec[3],
                    "downsample_ratio": dsr,
                },
            )
            rec = [r1, r2, r3, r4]
            alpha = np.clip(pha[0, 0] * 255.0, 0, 255).astype(np.uint8)
            proc.stdin.write(alpha.tobytes())
            idx += 1
    finally:
        cap.release()
        proc.stdin.close()
        ret = proc.wait()

    return ret


if __name__ == "__main__":
    sys.exit(main())
