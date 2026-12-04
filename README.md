# Photo-to-Game-Asset Pipeline

CSUN senior project, Fall 2026, by Cesar Salcido O'Ferra and Daniel Silvas.

Take photos of a real object on your phone and get back a 3D model you can drop into a game engine: a
textured mesh as GLB and FBX, plus a skeleton when it's a character or a creature. You can make a quick model
from a single photo, or an **accurate scan** from 8 or more photos, which is measured to the real object's size.

Everything runs on our own computers with open models, so there's no per-model fee. The paid
[Meshy](https://www.meshy.ai) API is still supported as an option.

## What works right now

| Part | Status |
|---|---|
| **Backend API** (`backend/`) | Working. Checks photo quality (blur, light, size), runs a job queue that picks up again after a restart, and stores every result. 32 automated tests. |
| **Phone test page** (served by the backend at `/`) | Working. Take or pick photos, choose quick model or accurate scan, watch progress, view and download the result. Bare on purpose: the polished apps replace it. |
| **Quick model: one photo** | Working. Hunyuan3D-2 makes the shape and texture on a local GPU, in about 1 minute on an RTX 3060. |
| **Quick model: several angles** | Working. Adding left, back or right photos uses the multi-view model, which sees the sides instead of guessing them. |
| **Auto-rigging** | Working. UniRig adds a skeleton and skin weights for any body plan (people, animals, creatures), in about 2 more minutes. |
| **FBX export** | Working. Exports are checked with Autodesk's FBX SDK (`generator/tools/check_fbx.py`). |
| **Accurate scan** (photogrammetry) | Working. COLMAP measures the object from 8+ photos; outlines, depth estimates and a gap fill cover the parts photos can't measure. You type the object's longest side to set the size. Every point of the model records whether it was measured or filled in, and if the photos can't support a measured model the result is labeled an estimate and the reason is given. Tested on rendered parts of known size and on a few real objects; a check against calipers on a real part is still to do. |
| **Object classifier** | Working. You pick prop, character or creature by hand, or the backend asks any OpenAI-compatible vision model. |
| **Firebase capture app + sync** (`firebase/`) | Working on the local Firebase emulators. Not deployed to the live project yet (Storage needs the Blaze plan). |
| **Meshy** | The client is written and follows Meshy's documented API. Without a key the backend uses an offline mock, which is what the tests run against. |
| **Desktop hub and Unity Editor package** | In progress (Daniel). Not in this repo yet. |

## How it fits together

```
 Phone (test page or Firebase capture app)
        │  photos
        ▼
 backend/  FastAPI on port 8000 ── photo checks ── classifier ── job queue ── SQLite + files
        │
        │  HTTP (GENERATOR=local)
        ▼
 generator/  FastAPI on port 8100, NVIDIA GPU
   ├─ quick model:    rembg  →  Hunyuan3D-2 shape  →  Hunyuan3D-Paint texture  →  GLB + FBX
   ├─ rigging:        UniRig skeleton + skin weights  →  rigged GLB + FBX (Blender as a Python module)
   └─ accurate scan:  COLMAP  →  outlines + depth + gap fill  →  sized GLB + FBX, with a per-point source map
```

The backend runs on any computer. The generator needs Linux (or WSL2 on Windows) and an NVIDIA GPU with 12 GB
or more. Without a generator the backend runs in **mock mode** and returns colored placeholder cubes, which
is enough to build and test the apps.

## Install

Each script sets up the backend in `backend/.venv`, writes `backend/.env` the first time (it never
overwrites one you've edited), and runs the tests to check the install. Running a script again is safe.

| System | Command | What you get |
|---|---|---|
| **Linux** | `install/linux.sh` | Backend. If an NVIDIA GPU is found it asks whether to also build the generator (or pass `--generator` / `--no-generator`). |
| **Windows** | `powershell -ExecutionPolicy Bypass -File install\windows.ps1` | Backend in mock mode. Add `-Generator` to build the generator inside WSL2, or `-GeneratorUrl http://<GPU PC's IP>:8100` to use another computer's. |
| **macOS** | `install/mac.sh` | Backend in mock mode. Add `--generator-url http://<GPU PC's IP>:8100` to send work to a Linux or Windows PC that runs the generator. |

**You need:**
- **All systems:** Python 3.10 or newer, and Git. On macOS, install Python from [python.org](https://www.python.org/downloads/macos/) or with `brew install python@3.12`, because the one that comes with macOS is too old. On Windows, use [python.org](https://www.python.org/downloads/windows/) or `winget install Python.Python.3.12`.
- **Generator only:** an NVIDIA GPU with 12 GB+ of VRAM, the CUDA 12.4 toolkit, and about 25 GB of disk for model weights, which download the first time they're used. The full generator build is [`generator/setup.sh`](generator/setup.sh), which the Linux and Windows scripts run for you.

We've tested the Linux script and the macOS script's steps (on Linux). The Windows script hasn't been run
on a Windows machine yet; if something breaks, the manual steps in [`backend/README.md`](backend/README.md)
work the same on every system.

## Run

1. **Generator** (skip in mock mode). On the GPU computer:
   ```bash
   cd generator
   .venv/bin/uvicorn server:app --host 127.0.0.1 --port 8100    # use --host 0.0.0.0 if another computer's backend uses it
   ```
2. **Backend**:
   ```bash
   cd backend
   .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000     # Windows: .venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
3. Open `http://127.0.0.1:8000` on the computer, or `http://<computer's IP>:8000` on a phone on the same Wi-Fi.

Settings such as which generator, which classifier and Firebase are in `backend/.env`; every option is
explained in [`backend/.env.example`](backend/.env.example).

### Tips for accurate scans

- Take **20 or more photos**, moving the phone around the object. Don't turn the object in place: the scan
  needs the background to stay still, and turning the object makes the result fall back to an estimate.
- Fill the frame. A piece that covers less than about 20% of the photo gets a warning.
- Measure the object's longest side with a ruler and type it in; that sets the model's size.
- Open `model_sources.glb` to see which parts were measured (blue) and which were filled in (orange and pink).

## Repo layout

| Folder | What | Read more |
|---|---|---|
| `backend/` | Python API: photo checks, classifier, job queue, phone test page | [`backend/README.md`](backend/README.md) |
| `generator/` | Our local 3D generator: Hunyuan3D-2, UniRig, COLMAP scans | [`generator/README.md`](generator/README.md) |
| `firebase/` | Firebase project: website, capture app, security rules | [`firebase/README.md`](firebase/README.md) (first-time setup guide) |
| `docs/API.md` | How the apps talk to the backend | [`docs/API.md`](docs/API.md) |
| `install/` | Install scripts for Linux, Windows and macOS | this page |
| `papers/` | Our proposal and presentation | [`papers/README.md`](papers/README.md) |
| `images/` | Photos from our first tests, used in the deck | |

Project website: <https://senior-project-7c405.web.app>

## Papers

- [Project proposal (PDF)](papers/project-proposal.pdf)
- [Proposal presentation (PowerPoint)](papers/proposal-presentation.pptx), also on [Google Slides](https://docs.google.com/presentation/d/1xjPp4wiEjNlmCnTS_-x7akpRfttp9ZEmj9IWYrSSOcY/edit?usp=sharing)

## Open-source pieces we build on

| What | Used for | License |
|---|---|---|
| [Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) (Tencent) | Shape and texture from photos | Tencent Hunyuan 3D 2.0 Community License: free for us; doesn't cover the EU, UK or South Korea |
| [UniRig](https://github.com/VAST-AI-Research/UniRig) (SIGGRAPH 2025) | Skeleton and skin weights | MIT |
| [COLMAP](https://colmap.github.io) / pycolmap | Measuring the object from photos | BSD |
| [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) (Small) | Depth for plain surfaces in scans | Apache 2.0 |
| [rembg](https://github.com/danielgatis/rembg) | Background removal | MIT |
| [Blender](https://www.blender.org) as a Python module | GLB to FBX conversion | GPL (used as a tool, not shipped) |
| Autodesk FBX SDK | Checking FBX exports | Autodesk license (optional, not shipped) |

## License

Our code is under the [MIT License](LICENSE). The models above keep their own licenses.
