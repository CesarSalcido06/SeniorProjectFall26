"""Photogrammetry scans: runs tools/scan_pipeline.py and tools/scan_fill.py in their own environment (.venv-scan).

COLMAP's Python package brings its own CUDA libraries, so it stays apart from Hunyuan's environment.
"""
import json
import shutil
import subprocess
from pathlib import Path

GENERATOR_DIR = Path(__file__).resolve().parent.parent
PYTHON = GENERATOR_DIR / ".venv-scan" / "bin" / "python"
SCRIPT = GENERATOR_DIR / "tools" / "scan_pipeline.py"
FILL_SCRIPT = GENERATOR_DIR / "tools" / "scan_fill.py"
# The environment with torch, for the depth model
AI_PYTHON = GENERATOR_DIR / ".venv" / "bin" / "python"
TIMEOUT_SECONDS = 60 * 60


class ScanError(RuntimeError):
    pass


def available() -> bool:
    return PYTHON.exists()


def run(photos: Path, work: Path, longest_mm: float | None, ai_depth: bool, progress, check_mm: float | None = None) -> dict:
    """Returns the report. If its mode is "measured", work/model.glb is the model. Raises ScanError with a message for the user."""
    try:
        return _run_once(photos, work, longest_mm, ai_depth, progress, check_mm)
    except Crashed:
        # COLMAP has crashed once (Dec 17, 2026) on photos that then scanned fine. Try once more before
        # telling the user their scan failed.
        progress(1, "the scanner crashed, trying again")
        # Keep the crashed run's log next to the work folder, so the crash can still be looked into
        if (work / "scan.log").exists():
            shutil.copy(work / "scan.log", work.parent / "crashed_scan.log")
        shutil.rmtree(work, ignore_errors=True)
        return _run_once(photos, work, longest_mm, ai_depth, progress, check_mm)


class Crashed(ScanError):
    """The scan process was killed by a signal (a native crash), not stopped by a problem with the photos."""


def _run_once(photos: Path, work: Path, longest_mm: float | None, ai_depth: bool, progress, check_mm: float | None) -> dict:
    work.mkdir(parents=True, exist_ok=True)
    cmd = [str(PYTHON), str(SCRIPT), str(photos), str(work), "--ai-python", str(AI_PYTHON)]
    if longest_mm:
        cmd += ["--longest-mm", str(longest_mm)]
    if check_mm:
        cmd += ["--check-mm", str(check_mm)]
    if ai_depth:
        cmd += ["--ai-depth"]
    failure = None
    log_lines: list[str] = []
    with (work / "scan.log").open("w") as log:
        process = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
        try:
            for line in process.stdout:
                log.write(line)
                log.flush()
                log_lines = (log_lines + [line.strip()])[-5:]
                if line.startswith("PROGRESS "):
                    _, pct, stage = line.strip().split(" ", 2)
                    progress(int(pct), stage)
                elif line.startswith("ERROR "):
                    failure = line[6:].strip()
            code = process.wait(timeout=TIMEOUT_SECONDS)
        finally:
            if process.poll() is None:
                process.kill()
    if failure:
        raise ScanError(failure)
    if code < 0:
        raise Crashed(f"Scan crashed (signal {-code}). Please try again.")
    if code != 0:
        raise ScanError(f"Scan crashed (exit {code}): {' | '.join(log_lines)}")
    return json.loads((work / "report.json").read_text())


def pick_fill_photos(work: Path) -> dict[str, Path]:
    """The photos to give Hunyuan3D: {"front": path, and whichever of left/back/right there were shots from}."""
    done = subprocess.run([str(PYTHON), str(FILL_SCRIPT), "pick", str(work)], capture_output=True, text=True, errors="replace")
    if done.returncode != 0:
        raise ScanError(f"Couldn't pick photos for the gap fill: {done.stdout[-300:]} {done.stderr[-300:]}")
    return {view: Path(path) for view, path in json.loads(done.stdout.strip().splitlines()[-1]).items()}


def use_estimate(work: Path, ai_model: Path) -> dict:
    """For a scan that couldn't be measured: makes the AI model the result. Returns the updated report."""
    with (work / "fill.log").open("w") as log:
        done = subprocess.run(
            [str(PYTHON), str(FILL_SCRIPT), "estimate", str(work), str(ai_model)],
            stdout=log, stderr=subprocess.STDOUT, timeout=TIMEOUT_SECONDS,
        )
    if done.returncode != 0:
        # A check that turned the AI model down prints "ERROR <message for the user>"; pass that on as is
        said = [line[6:] for line in (work / "fill.log").read_text(errors="replace").splitlines() if line.startswith("ERROR ")]
        raise ScanError(said[-1] if said else f"Finishing the AI model crashed (exit {done.returncode}); see {work / 'fill.log'}")
    return json.loads((work / "report.json").read_text())


def game_ready(task_dir: Path, out: Path) -> None:
    """A solid, textured copy of a finished scan for rigging (tools/game_ready.py). The scan itself isn't changed."""
    work = task_dir / "work"
    cmd = [str(AI_PYTHON), str(GENERATOR_DIR / "tools" / "game_ready.py"), str(task_dir / "model.glb"), str(out)]
    for flag, name in (("--bridge", "bridge.glb"), ("--open-space", "open_space.npz")):
        if (work / name).exists():
            cmd += [flag, str(work / name)]
    out.parent.mkdir(parents=True, exist_ok=True)
    with (out.parent / "game_ready.log").open("w") as log:
        done = subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, timeout=TIMEOUT_SECONDS)
    if done.returncode != 0:
        tail = (out.parent / "game_ready.log").read_text().strip().splitlines()[-1:]
        raise ScanError(f"Couldn't make a clean copy of the scan to rig: {' '.join(tail)}")


def fill_gaps(work: Path, ai_model: Path) -> dict:
    """Uses the Hunyuan3D model for what the scan is missing. Returns the updated report."""
    with (work / "fill.log").open("w") as log:
        done = subprocess.run(
            [str(PYTHON), str(FILL_SCRIPT), "merge", str(work), str(ai_model)],
            stdout=log, stderr=subprocess.STDOUT, timeout=TIMEOUT_SECONDS,
        )
    if done.returncode != 0:
        raise ScanError(f"The gap fill crashed (exit {done.returncode}); see {work / 'fill.log'}")
    return json.loads((work / "report.json").read_text())
