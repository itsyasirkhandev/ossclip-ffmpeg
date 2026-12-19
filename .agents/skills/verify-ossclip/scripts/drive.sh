#!/usr/bin/env bash
# Deterministic ossclip-ffmpeg verification harness.
# Usage:
#   drive.sh [doctor|transcribe|analyze|diagram|produce|all] [fixture-name] [--evidence-dir <dir>]
# Examples:
#   .agents/skills/verify-ossclip/scripts/drive.sh transcribe
#   .agents/skills/verify-ossclip/scripts/drive.sh all --evidence-dir verification-evidence
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$REPO"

CLI=(bun "$REPO/apps/cli/src/index.ts")
MODE="transcribe"
FIXTURE="fixture"
EVIDENCE_DIR=""

# Parse arguments
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --evidence-dir)
      [[ $# -ge 2 ]] || { echo "FAIL: --evidence-dir requires a path" >&2; exit 2; }
      EVIDENCE_DIR="$2"
      shift 2
      ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [[ ${#POSITIONAL[@]} -ge 1 ]]; then
  case "${POSITIONAL[0]}" in
    doctor|transcribe|analyze|diagram|produce|all)
      MODE="${POSITIONAL[0]}"
      if [[ ${#POSITIONAL[@]} -ge 2 ]]; then
        FIXTURE="${POSITIONAL[1]}"
      fi
      ;;
    *)
      # Backwards-compatible shorthand: drive.sh landscape
      MODE="transcribe"
      FIXTURE="${POSITIONAL[0]}"
      ;;
  esac
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ -n "$EVIDENCE_DIR" ]]; then
  case "$EVIDENCE_DIR" in
    /*) EVIDENCE="$EVIDENCE_DIR" ;;
    *)  EVIDENCE="$REPO/$EVIDENCE_DIR" ;;
  esac
else
  EVIDENCE="$REPO/docs/verification/$STAMP-$MODE"
fi

WD="$(mktemp -d "${TMPDIR:-/tmp}/ossclip-verify-XXXXXX")"
mkdir -p "$EVIDENCE"

# Evidence lives outside $WD on purpose so cleanup can never delete proof artifacts.
cleanup() {
  rm -rf "$WD"
}
trap cleanup EXIT

# Resolve or synthesize a deterministic fixture video without mutating fixtures/ in git.
resolve_fixture_video() {
  local name="$1"
  local committed="$REPO/fixtures/$name.mp4"
  if [[ -f "$committed" ]]; then
    echo "$committed"
    return 0
  fi

  if [[ "$name" != "fixture" ]]; then
    echo "FAIL: fixtures/$name.mp4 not found. Generate it with: bun ./scripts/make-fixture.mjs" >&2
    exit 1
  fi

  # Synthesize a deterministic 1080x1920 @ 30fps, 17.90s speech-envelope video inside $WD
  # directly from the committed fixtures/fixture.transcript.json so silence boundaries match
  # even on machines without espeak-ng.
  local synth="$WD/fixture.mp4"
  if [[ -f "$synth" ]]; then
    echo "$synth"
    return 0
  fi

  echo "▸ fixtures/fixture.mp4 absent — synthesizing deterministic 17.90s speech-envelope fixture into scratch dir" >&2
  python3 - "$REPO/fixtures/fixture.transcript.json" "$synth" <<'PY'
import json, subprocess, sys

transcript_path, out_mp4 = sys.argv[1], sys.argv[2]
data = json.loads(open(transcript_path, encoding="utf-8").read())
words = data["words"]
# Build an ffmpeg volume expression that turns a 220Hz tone ON during each word span
# and 0 (silence) outside word spans, matching the exact 17.90s ground-truth timeline.
conds = "+".join(f"between(t,{w['start']},{w['end']})" for w in words)
aexpr = f"if(gt({conds},0),0.35*sin(2*PI*220*t),0)"
subprocess.run(
    [
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=17.90",
        "-f", "lavfi", "-i", f"aevalsrc='{aexpr}':s=22050:d=17.90",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
        "-c:a", "aac", "-shortest", out_mp4,
    ],
    check=True,
)
PY
  echo "$synth"
}

run_doctor() {
  local out_dir="$1"
  mkdir -p "$out_dir"
  echo "== doctor =="
  # doctor exits 1 when optional tools (whisper, LLM, editor-dist) are missing; capture output
  # and assert the required offline prerequisites (ffmpeg, ffprobe) are green.
  "${CLI[@]}" doctor 2>&1 | tee "$out_dir/doctor.txt" || true

  local failed=0
  for req in ffmpeg ffprobe; do
    if grep -qE "✓[[:space:]]+${req}[[:space:]]" "$out_dir/doctor.txt"; then
      echo "PASS  doctor: $req"
    else
      echo "FAIL  doctor: $req is not green"
      failed=1
    fi
  done
  [[ $failed -eq 0 ]] || exit 1
}

run_transcribe() {
  local name="$1"
  local out_dir="$2"
  mkdir -p "$out_dir"

  local video
  video="$(resolve_fixture_video "$name")"
  local t_wd="$WD/transcribe-$name"
  mkdir -p "$t_wd"

  echo "== drive: transcribe $name =="
  local transcript_arg=()
  if [[ -f "$REPO/fixtures/$name.transcript.json" ]]; then
    transcript_arg=(--transcript "$REPO/fixtures/$name.transcript.json")
  fi

  "${CLI[@]}" transcribe "$video" "${transcript_arg[@]}" --workdir "$t_wd/standard" 2>&1 \
    | tee "$out_dir/stdout.txt"

  local run_dir
  run_dir="$(find "$t_wd/standard" -maxdepth 1 -mindepth 1 -type d | head -1)"
  [[ -n "$run_dir" ]] || { echo "FAIL: no run directory under $t_wd/standard"; exit 1; }
  cp "$run_dir"/*.json "$run_dir"/report.txt "$out_dir"/ 2>/dev/null || true

  # Verify cleanup-level monotonicity on the default fixture (exact <= standard <= aggressive removed)
  local exact_dir="" aggressive_dir=""
  if [[ "$name" == "fixture" ]]; then
    "${CLI[@]}" transcribe "$video" "${transcript_arg[@]}" --cleanup exact --workdir "$t_wd/exact" > "$out_dir/stdout-exact.txt" 2>&1
    "${CLI[@]}" transcribe "$video" "${transcript_arg[@]}" --cleanup aggressive --workdir "$t_wd/aggressive" > "$out_dir/stdout-aggressive.txt" 2>&1
    exact_dir="$(find "$t_wd/exact" -maxdepth 1 -mindepth 1 -type d | head -1)"
    aggressive_dir="$(find "$t_wd/aggressive" -maxdepth 1 -mindepth 1 -type d | head -1)"
  fi

  echo "== assertions: transcribe =="
  python3 - "$run_dir" "$name" "$exact_dir" "$aggressive_dir" <<'PY'
import json, pathlib, sys

run = pathlib.Path(sys.argv[1])
fixture = sys.argv[2]
exact_dir = pathlib.Path(sys.argv[3]) if sys.argv[3] else None
agg_dir = pathlib.Path(sys.argv[4]) if sys.argv[4] else None

p = json.loads((run / "production.json").read_text())
rp = json.loads((run / "render-props.json").read_text())
fails = []

def check(label, got, want=None, predicate=None):
    ok = predicate(got) if predicate else got == want
    print(f"{'PASS' if ok else 'FAIL'}  {label}: {got!r}" + ("" if ok else f"  (want {want!r})"))
    if not ok:
        fails.append(label)

check("production.json version", p.get("version"), 1)
check("cleanup level", p.get("cleanup"), "standard")
check("cutlist non-empty", len(p.get("cutlist", [])), predicate=lambda n: n > 0)
check("render dimensions", p.get("render"), {"width": 1080, "height": 1920, "fps": 30})
check("transcript has words", len(p.get("transcript", {}).get("words", [])), predicate=lambda n: n > 0)
check("render-props has spans", len(rp.get("spans", [])), predicate=lambda n: n > 0)
check("render-props has captionLines", len(rp.get("captionLines", [])), predicate=lambda n: n > 0)

if fixture == "fixture":
    check("baseline: 22 words", len(p["transcript"]["words"]), 22)
    cuts = [c for c in p["cutlist"] if c.get("kind") == "remove"]
    check("baseline: >= 3 cuts", len(cuts), predicate=lambda n: n >= 3)
    dur = round(p["source"]["probe"]["duration"], 2)
    check("baseline: source ~17.90s", dur, predicate=lambda d: abs(d - 17.9) <= 0.1)

    if exact_dir and agg_dir:
        def removed_sec(d):
            prod = json.loads((d / "production.json").read_text())
            return round(sum(c["srcOut"] - c["srcIn"] for c in prod["cutlist"] if c.get("kind") == "remove"), 3)
        r_exact = removed_sec(exact_dir)
        r_std = removed_sec(run)
        r_agg = removed_sec(agg_dir)
        check(
            "cleanup monotonicity (exact <= standard <= aggressive)",
            (r_exact, r_std, r_agg),
            predicate=lambda t: t[0] <= t[1] <= t[2] and t[1] > t[0],
        )

print()
print("FAILED: " + ", ".join(fails) if fails else "all transcribe assertions passed")
sys.exit(1 if fails else 0)
PY
}

run_analyze() {
  local out_dir="$1"
  mkdir -p "$out_dir"

  local video
  video="$(resolve_fixture_video "fixture")"
  local a_wd="$WD/analyze"
  mkdir -p "$a_wd"

  echo "== drive: analyze + analyse (fcpxml) =="
  "${CLI[@]}" analyze "$video" \
    --transcript "$REPO/fixtures/fixture.transcript.json" \
    --format fcpxml \
    --workdir "$a_wd/us" \
    --out "$a_wd/cuts.fcpxml" 2>&1 | tee "$out_dir/stdout.txt"

  "${CLI[@]}" analyse "$video" \
    --transcript "$REPO/fixtures/fixture.transcript.json" \
    --format fcpxml \
    --workdir "$a_wd/uk" \
    --out "$a_wd/cuts-uk.fcpxml" > "$out_dir/stdout-analyse.txt" 2>&1

  cp "$a_wd/cuts.fcpxml" "$out_dir/cuts.fcpxml"

  echo "== assertions: analyze =="
  diff -q "$a_wd/cuts.fcpxml" "$a_wd/cuts-uk.fcpxml" >/dev/null \
    && echo "PASS  analyze and analyse produce identical fcpxml" \
    || { echo "FAIL  analyze and analyse outputs differ"; exit 1; }

  python3 - "$a_wd/cuts.fcpxml" "$a_wd/us" <<'PY'
import json, pathlib, sys, xml.etree.ElementTree as ET

fcpxml_path = pathlib.Path(sys.argv[1])
us_root = pathlib.Path(sys.argv[2])
run_dir = next(p for p in us_root.iterdir() if p.is_dir())
prod = json.loads((run_dir / "production.json").read_text())
expected_cuts = sum(1 for c in prod["cutlist"] if c.get("kind") == "remove")

root = ET.fromstring(fcpxml_path.read_text(encoding="utf-8"))
markers = root.findall(".//marker")
assert root.tag == "fcpxml", f"unexpected root tag: {root.tag}"
assert len(markers) == expected_cuts and len(markers) > 0, (
    f"marker count {len(markers)} != cutlist cuts {expected_cuts}"
)
print(f"PASS  fcpxml valid XML with {len(markers)} markers matching production.json cuts")
PY
}

run_diagram() {
  local out_dir="$1"
  mkdir -p "$out_dir"

  local d_wd="$WD/diagram"
  mkdir -p "$d_wd"

  echo "== drive: diagram (call-router-diagram.json) =="
  "${CLI[@]}" diagram "$REPO/fixtures/call-router-diagram.json" \
    --preview-png "$d_wd/diagram.png" \
    -o "$d_wd/diagram.mp4" 2>&1 | tee "$out_dir/stdout.txt"

  ffprobe -v error \
    -show_entries stream=codec_name,width,height \
    -show_entries format=duration,size \
    -of default=noprint_wrappers=1 "$d_wd/diagram.mp4" | tee "$out_dir/ffprobe.txt"

  cp "$d_wd/diagram.png" "$out_dir/diagram.png"

  echo "== assertions: diagram =="
  grep -q "codec_name=h264" "$out_dir/ffprobe.txt" || { echo "FAIL  diagram missing h264 stream"; exit 1; }
  local dur
  dur="$(sed -n 's/^duration=//p' "$out_dir/ffprobe.txt" | head -1)"
  awk -v d="$dur" 'BEGIN { exit (d > 1) ? 0 : 1 }' || { echo "FAIL  diagram duration $dur <= 1s"; exit 1; }
  [[ -s "$out_dir/diagram.png" ]] || { echo "FAIL  diagram.png missing or empty"; exit 1; }
  echo "PASS  diagram rendered h264 MP4 (${dur}s) and non-empty PNG preview"
}

run_produce() {
  local out_dir="$1"
  mkdir -p "$out_dir"

  local video
  video="$(resolve_fixture_video "fixture")"
  local p_wd="$WD/produce"
  mkdir -p "$p_wd"

  echo "== drive: produce (offline FFmpeg render) =="
  "${CLI[@]}" produce "$video" \
    --transcript "$REPO/fixtures/fixture.transcript.json" \
    --no-llm --no-open-editor --no-youtube \
    --workdir "$p_wd/work" \
    -o "$p_wd/out.mp4" 2>&1 | tee "$out_dir/stdout.txt"

  local run_dir
  run_dir="$(find "$p_wd/work" -maxdepth 1 -mindepth 1 -type d | head -1)"
  [[ -n "$run_dir" ]] || { echo "FAIL: no run directory under $p_wd/work"; exit 1; }
  cp "$run_dir"/production.json "$run_dir"/render-props.json "$run_dir"/report.txt "$out_dir"/ 2>/dev/null || true

  ffprobe -v error \
    -show_entries stream=codec_name,width,height \
    -show_entries format=duration,size \
    -of default=noprint_wrappers=1 "$p_wd/out.mp4" | tee "$out_dir/ffprobe.txt"

  echo "== assertions: produce =="
  python3 - "$out_dir/ffprobe.txt" "$run_dir/render-props.json" <<'PY'
import json, pathlib, sys

probe_text = pathlib.Path(sys.argv[1]).read_text()
rp = json.loads(pathlib.Path(sys.argv[2]).read_text())

lines = [l.strip() for l in probe_text.splitlines() if "=" in l]
vals = {}
codecs = []
for l in lines:
    k, v = l.split("=", 1)
    if k == "codec_name":
        codecs.append(v)
    else:
        vals[k] = v

assert "h264" in codecs, f"missing h264 video stream: {codecs}"
assert "aac" in codecs, f"missing aac audio stream: {codecs}"
assert vals.get("width") == "1080" and vals.get("height") == "1920", f"unexpected dimensions: {vals}"
actual_dur = float(vals["duration"])
planned_dur = float(rp["outputDurationSec"])
delta = abs(actual_dur - planned_dur)
assert actual_dur > 1.0, f"output duration too short: {actual_dur}"
assert delta <= 0.35, f"rendered duration {actual_dur:.3f}s deviates from planned {planned_dur:.3f}s by {delta:.3f}s"
print(f"PASS  produce rendered 1080x1920 h264+aac MP4 ({actual_dur:.3f}s vs planned {planned_dur:.3f}s, delta {delta:.3f}s)")
PY
}

case "$MODE" in
  doctor)
    run_doctor "$EVIDENCE"
    ;;
  transcribe)
    run_doctor "$EVIDENCE"
    run_transcribe "$FIXTURE" "$EVIDENCE"
    ;;
  analyze)
    run_doctor "$EVIDENCE"
    run_analyze "$EVIDENCE"
    ;;
  diagram)
    run_doctor "$EVIDENCE"
    run_diagram "$EVIDENCE"
    ;;
  produce)
    run_doctor "$EVIDENCE"
    run_produce "$EVIDENCE"
    ;;
  all)
    run_doctor "$EVIDENCE/doctor"
    run_transcribe "fixture" "$EVIDENCE/transcribe"
    run_analyze "$EVIDENCE/analyze"
    run_diagram "$EVIDENCE/diagram"
    run_produce "$EVIDENCE/produce"
    ;;
esac

echo
echo "evidence: $EVIDENCE"
