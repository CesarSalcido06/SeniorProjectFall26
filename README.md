# Photo-to-Game-Asset Pipeline

CSUN senior project, Fall 2026, by Cesar Salcido O'Ferra and Daniel Silvas.

Take photos of a real object on your phone and get back a 3D model you can drop into a game engine: a
textured mesh as GLB and FBX, plus a skeleton when it's a character or a creature. You can make a quick model
from a single photo, or an **accurate scan** from 8 or more photos, which is measured to the real object's size.

Everything runs on our own computers with open models, so there's no per-model fee. The paid
[Meshy](https://www.meshy.ai) API is still supported as an option.

This README is our instruction book. Read Parts 1 to 4 to get it running on one computer, and Parts 5 and 6
to put it online as a team.

## Contents

1. [What works right now](#1-what-works-right-now)
2. [How it fits together](#2-how-it-fits-together)
3. [Hardware you need](#3-hardware-you-need)
4. [Install and run on one computer](#4-install-and-run-on-one-computer)
5. [Team plan: going live on Firebase](#5-team-plan-going-live-on-firebase)
6. [Working together day to day](#6-working-together-day-to-day)
7. [What's next](#7-whats-next)
8. [Troubleshooting](#8-troubleshooting)
9. [Reference: repo layout, papers, licenses](#9-reference)

---

## 1. What works right now

| Part | Status |
|---|---|
| **Backend API** (`backend/`) | Working. Checks photo quality (blur, light, size), runs a job queue that picks up again after a restart, and stores every result. 41 automated tests (with the Firebase emulators running). |
| **Phone test page** (served by the backend at `/`) | Working. Take or pick photos, choose quick model or accurate scan, watch progress, view and download the result. Bare on purpose: the polished apps replace it. |
| **Quick model: one photo** | Working. Hunyuan3D-2 makes the shape and texture on a local GPU, in about 1 minute on an RTX 3060. |
| **Quick model: several angles** | Working. The capture app asks for all four sides (front, left, back, right), which uses the multi-view model, so it sees the sides instead of guessing them. |
| **Auto-rigging** | Working. UniRig adds a skeleton and skin weights for any body plan (people, animals, creatures), in about 2 more minutes. Accurate scans can be rigged too: `generator/tools/game_ready.py` first rebuilds the scan as one closed, textured piece (within about 2 mm of the scan), so the rig doesn't tear it. |
| **FBX export** | Working. Exports are checked with Autodesk's FBX SDK (`generator/tools/check_fbx.py`). |
| **Accurate scan** (photogrammetry) | Working. COLMAP measures the object from 8+ photos; outlines, depth estimates and a gap fill cover the parts photos can't measure. You type the object's longest side to set the size. Every point of the model records whether it was measured or filled in, and if the photos can't support a measured model the result is labeled an estimate and the reason is given. Tested on rendered parts of known size and on a few real objects; a check against calipers on a real part is still to do. |
| **Object classifier** | Working. You pick prop, character or creature by hand, or the backend asks any OpenAI-compatible vision model. |
| **Firebase capture app + sync** (`firebase/`) | Live at https://senior-project-7c405.web.app/capture/ since Dec 17, 2026. Quick models (four photos, one from each side) and accurate scans, with rigging for characters, creatures and scans. Tested on Android Chrome and iPhone Safari engines and with a classmate's Galaxy S24; jobs run on the team PC, which has to be on. |
| **Meshy** | The client is written and follows Meshy's documented API. Without a key the backend uses an offline mock, which is what the tests run against. |
| **Desktop hub and Unity Editor package** | In progress (Daniel). Not in this repo yet. |

Test reports: [Dec 17 scanner update](docs/reports/2026-12-17-scanner-update/README.md) (the Nov 6 bottle, box and teardrop run again, now rigged; PDF in the same folder).

### Example: a figurine photographed on a phone (Dec 17, 2026)

A Miffy figurine, about 5 cm tall, photographed from four sides with a Galaxy S24 in Chrome and sent
through the live capture page as a character. The team PC made the model and its skeleton in about
3.5 minutes. Autodesk's FBX checker passed `rigged.fbx`: 20,000 vertices, a texture, 10 bones, and every
vertex weighted.

![The four phone photos on top, the rigged model from the front, side, back and below underneath](docs/images/miffy-test/photos_vs_model.jpg)

| Front | Left | Back | Right |
|---|---|---|---|
| ![front photo](docs/images/miffy-test/photo_front.jpg) | ![left photo](docs/images/miffy-test/photo_left.jpg) | ![back photo](docs/images/miffy-test/photo_back.jpg) | ![right photo](docs/images/miffy-test/photo_right.jpg) |
| ![model, front](docs/images/miffy-test/model_front.jpg) | ![model, side](docs/images/miffy-test/model_side.jpg) | ![model, back](docs/images/miffy-test/model_back.jpg) | ![model, below](docs/images/miffy-test/model_below.jpg) |

The shape (ears, shirt, arms, the puzzle-piece base) came out right. What the photos cost it: the
figurine fills only about a tenth of each frame and the room was dim, so the face is missing, the back of
the head is gray, the base showing behind it left a smudge on the shirt, and the small lettering is
scrambled. Getting close enough that the piece fills about half the frame, in brighter light, fixes most of this.

### More phone tests: a printed ghost and a toy taxi (Dec 17, 2026)

Daniel sent two quick models through the live site right after the Miffy test, both as objects (no
skeleton), four photos each.

![Ghost: the four photos on top, the 3D model below](docs/images/ghost-test/photos_vs_model.jpg)

A green 3D-printed ghost. The hollow eyes, the open mouth, the hands on the cheeks, the band around the
bottom and the hole on top all came out. The underside is open, where the print is hollow. The "right"
photo was taken from above instead of from the side, and it still worked.

![Taxi: the four photos on top, the 3D model below](docs/images/taxi-test/photos_vs_model.jpg)

A die-cast toy taxi. The body, wheels, roof sign and checker stripe are right. The shiny chrome bumpers
and grille came out purple-blue, and "TAXI" and "New York City" are scrambled. Shiny parts and bright
reflections on a dark desk are hard for the texture step; small text always comes out scrambled.

## 2. How it fits together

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

Once the project is live, Firebase sits between the phone and the backend:

```
 Phone / website (Daniel)  ── photos + job ──>  Firebase              <── watches for new jobs ──  Cesar's PC
                           <── live progress ──  Firestore + Storage   ── progress + model files ──>  backend + GPU generator
```

The phone never talks to the backend directly. That means the website works from anywhere, and the PC with
the GPU never has to be reachable from the internet.

Without a generator the backend runs in **mock mode** and returns colored placeholder cubes, which is enough
to build and test the apps.

## 3. Hardware you need

**Backend only** (mock mode, or sending work to a GPU computer): any Windows, Mac or Linux computer that runs
Python 3.10 or newer, about 120 MB for the install, and room for saved jobs. No GPU.

**Generator** (quick models, rigging, accurate scans):

| | Minimum | What we've tested on |
|---|---|---|
| GPU | NVIDIA, 12 GB of VRAM | RTX 3060 12 GB (making a model peaks at 7.9 GB) |
| System | Linux, or Windows through WSL2, with the CUDA 12.4 toolkit | Linux |
| Disk | About 40 GB free: 13 GB of Python environments plus about 21 GB of model weights that download the first time each feature is used | |
| RAM / CPU | Not measured yet | 46 GB RAM, Ryzen 5 3600 |

The generator can't run on a Mac or on an AMD card. For an RTX 40-series card, set `TORCH_CUDA_ARCH_LIST=8.9`
before running `generator/setup.sh`.

**Phone:** any phone with a camera and a browser.

## 4. Install and run on one computer

### 4.1 Install

Each script sets up the backend in `backend/.venv`, writes `backend/.env` the first time (it never
overwrites one you've edited), and runs the tests to check the install. Running a script again is safe.

| System | Command | What you get |
|---|---|---|
| **Linux** (Fedora, Ubuntu and others) | `install/linux.sh` | Backend. If an NVIDIA GPU is found it asks whether to also build the generator (or pass `--generator` / `--no-generator`). |
| **Windows** | `powershell -ExecutionPolicy Bypass -File install\windows.ps1` | Backend in mock mode. Add `-Generator` to build the generator inside WSL2, or `-GeneratorUrl http://<GPU PC's IP>:8100` to use another computer's. |
| **macOS** | `install/mac.sh` | Backend in mock mode. Add `--generator-url http://<GPU PC's IP>:8100` to send work to a Linux or Windows PC that runs the generator. |

Before you start, install Python 3.10 or newer and Git. On macOS, get Python from
[python.org](https://www.python.org/downloads/macos/) or with `brew install python@3.12`, because the one
that comes with macOS is too old. On Windows, use [python.org](https://www.python.org/downloads/windows/)
or `winget install Python.Python.3.12`. On Fedora, `sudo dnf install python3 git` is all you need: the backend's tests
pass on Fedora 43's Python 3.14. The generator build itself is [`generator/setup.sh`](generator/setup.sh),
which the Linux and Windows scripts run for you.

We've tested the Linux script and the macOS script's steps (on Linux). The Windows script hasn't been run
on a Windows machine yet; if something breaks, the manual steps in [`backend/README.md`](backend/README.md)
work the same on every system.

### 4.2 Run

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

### 4.3 Tips for accurate scans

- Take **20 or more photos**, moving the phone around the object. Don't turn the object in place: the scan
  needs the background to stay still, and turning the object makes the result fall back to an estimate.
- Fill the frame. A piece that covers less than about 20% of the photo gets a warning.
- Measure the object's longest side with a ruler and type it in; that sets the model's size.
- Open `model_sources.glb` to see which parts were measured (blue) and which were filled in (orange and pink).

## 5. Team plan: going live on Firebase

We split the work by who has what:

| | Daniel: front end | Cesar: back end |
|---|---|---|
| **Owns** | The Firebase project (`senior-project-7c405`), the website and capture app (`firebase/public/`), the desktop hub, the Unity package | `backend/`, `generator/`, and the PC with the GPU that makes every model |
| **Works on** | His Fedora laptop, against the Firebase emulators with the backend in mock mode (Fedora steps are in `firebase/README.md` section 1) | His PC, against the live Firebase project |
| **Needs from the other** | Nothing to start building. A running backend only for the live test (5.3). | Editor access to the Firebase project (step D1) |

Do the steps in order. Each one ends with a check, so you know it worked before moving on.
The full screen-by-screen guide for the Firebase steps is [`firebase/README.md`](firebase/README.md) section 7.

### 5.1 Daniel: set up the Firebase project

**D1. Add Cesar to the project.**
Firebase console > `senior-project-7c405` > gear icon > **Project settings > Users and permissions > Add member**.
Enter Cesar's Google account and pick the **Editor** role.
*Check:* Cesar can open the project in the console.

**D2. Turn on billing (Blaze plan).**
Bottom left of the console > **Upgrade**. Storage requires the Blaze plan for every new project. It's
pay-as-you-go with a free allowance (5 GB of storage), far more than we use, but it needs a card on file.
When it asks, set a **budget alert of $1** so nothing can surprise us.
*Check:* the plan name at the bottom left says Blaze.

**D3. Turn on the services the capture app uses.**
- **Build > Authentication > Get started > Sign-in method > Anonymous > Enable.**
- **Build > Firestore Database > Create database**, location `us-west2`, *production mode*.
- **Build > Storage > Get started**, same location.

*Check:* all three show up in the Build menu without a "Get started" button.

**D4. Deploy the website, capture app and rules.** From the `firebase/` folder:
```bash
firebase login
firebase deploy
```
*Check:* https://senior-project-7c405.web.app still shows the homepage, and
https://senior-project-7c405.web.app/capture/ says **Live Firebase project** at the top.

**D5. Let the website download model files (one time).**
In Google Cloud Shell (the `>_` icon at the top right of https://console.cloud.google.com), upload
`firebase/storage-cors.json` and run:
```bash
gcloud storage buckets update gs://senior-project-7c405.firebasestorage.app --cors-file=storage-cors.json
```
*Check:* the command ends without an error. The real test is 5.3, when a finished model shows up in the page.

### 5.2 Cesar: connect the backend to the live project

**C1. Make a backend key.**
Console > **Project settings > Service accounts > Generate new private key**. Save the JSON file **outside the
repo** (for example `~/keys/`). It gives full access to the project: never commit it, and never send it in
chat or email. Because you're an Editor, you make your own and nobody has to pass a key around.
*Check:* `git status` in the repo doesn't list the file.

**C2. Point the backend at the live project.** In `backend/.env`:
```ini
GENERATOR=local
FIREBASE_PROJECT_ID=senior-project-7c405
FIREBASE_EMULATORS=false
FIREBASE_CREDENTIALS=/home/<you>/keys/<the key file>.json
```

**C3. Start the generator, then the backend** (Part 4.2).
*Check:* the backend prints `Firebase: linked to senior-project-7c405 (live project)`.

### 5.3 Both: first live test

1. Cesar's generator and backend are running (5.2).
2. Either of you opens https://senior-project-7c405.web.app/capture/ on a phone, on any network, and
   uploads a photo.
3. The job goes from *Waiting for the backend* to *Queued* to *Generating the 3D model*, and the finished
   model shows up in the page.

*Check:* in the Firebase console, **Firestore > jobs** has the job with `status: done`, and
**Storage > jobs/<job id>/** has `model.glb` and `model.fbx`.

If the job stays on *Waiting for the backend*, Cesar's backend isn't running or isn't linked; see Part 8. Jobs uploaded
while the backend is off aren't lost: it picks them up as soon as it starts.

### 5.4 Keeping it running

- **Models are only made while Cesar's PC is on** with the generator and backend running. Before a demo or a
  class, Cesar starts both and runs one test job.
- While the generator is working, it has the whole GPU to itself. On Cesar's PC that means other GPU programs
  get paused (see `generator/README.md`, "Sharing the GPU").
- Check the Blaze usage page now and then. Each job stores its photos and a few model files, usually a
  few MB each. **Remove** on the capture page only takes a job off the list; to free the space, delete its
  folder in the console under **Storage > jobs/**.

## 6. Working together day to day

### 6.1 Who changes what

| Folder | Owner | The other person |
|---|---|---|
| `firebase/public/` (website, capture app), desktop hub, Unity package | Daniel | reviews |
| `backend/`, `generator/`, `install/` | Cesar | reviews |
| `firebase/firestore.rules`, `firebase/storage.rules`, `docs/API.md` | **both** | both approve |

### 6.2 Git workflow

1. `git pull` on `main` before you start.
2. Make a branch for your change: `git checkout -b daniel/capture-restyle` or `cesar/scan-through-firebase`.
3. Commit, push, and open a pull request on GitHub.
4. The other person reviews it, especially anything in a shared folder. Merge when it's approved.
5. Never commit `backend/.env`, key files, or anything in `backend/data/` or `generator/data/`. The
   `.gitignore` blocks the usual names, but check `git status` before committing.

### 6.3 The job document is our contract

The phone and the backend only talk through Firestore documents at `jobs/{jobId}`. Every field is listed at
the top of [`backend/app/firebase_sync.py`](backend/app/firebase_sync.py), and the fields the phone is allowed
to write are the `hasOnly([...])` list in [`firebase/firestore.rules`](firebase/firestore.rules).

To add a field (for example a job name):
1. Agree on the name and type together, and write it in `docs/API.md`.
2. Daniel adds it to the `setDoc` in `firebase/public/capture/app.js` **and** to `hasOnly([...])` in `firestore.rules`.
3. Cesar reads it in `backend/app/firebase_sync.py`.
4. Test on the emulators (`firebase/README.md` section 4) before deploying, and deploy the rules together with the page:
   `firebase deploy --only hosting,firestore:rules`.

If only one side changes, the rules reject the write and the phone shows `permission-denied`.

### 6.4 Testing without the other person

- **Daniel:** run the Firebase emulators and the backend in mock mode on his laptop (`firebase/README.md`
  sections 3 and 4). Every job returns a colored cube in a few seconds, with the same fields and files as a
  real one.
- **Cesar:** run the backend tests (`cd backend && .venv/bin/python -m pytest -q`), and the Firebase tests
  against the emulators (`firebase/README.md`, "Tests").

## 7. What's next

| Task | Who | Notes |
|---|---|---|
| Scanner crashes | Cesar | COLMAP crashed in 2 of the last full scans on Dec 17; the generator now retries once and keeps the crashed run's log (`crashed_scan.log`). Find the cause. |
| Scans block the queue | both | A full scan holds the PC for about 25 minutes, and quick models wait behind it. |
| Restyle the capture app | Daniel | Keep the element `id`s `app.js` uses, or update `app.js` to match (`firebase/README.md` section 8). |
| Desktop hub | Daniel | Lists every job from Firestore and downloads the files (`firebase/README.md` section 8). |
| Unity Editor package | Daniel | Imports `rigged.fbx` or `model.fbx`; `docs/API.md` says which to use for each category. |
| Calipers check of a real scan | Cesar | Compare a scanned part against measurements of the real one. |
| RAM measurement for Part 3 | Cesar | Watch memory use during a real job. |

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| Job stays on *Waiting for the backend* | Cesar's backend isn't running, isn't linked (no `Firebase: linked` line), or is pointed at the emulators instead of the live project (`FIREBASE_EMULATORS`). |
| Phone shows `permission-denied` | The rules refused a field. The page and `firestore.rules` are out of step; see 6.3. |
| Capture page says *Couldn't sign in* | Anonymous sign-in isn't turned on (D3), or the emulators aren't running when testing locally. |
| Model doesn't show in the page, but the download links work | Storage CORS isn't set (D5). |
| Backend: `DefaultCredentialsError` | `FIREBASE_EMULATORS=false` but `FIREBASE_CREDENTIALS` is missing or points at the wrong file (C2). |
| Job **failed** with a generator error | The generator isn't running, or something else is using the GPU. Restart the generator, then press Retry. |
| Install script fails | Use the manual steps in `backend/README.md`. |

More fixes for the Firebase side are in [`firebase/README.md`](firebase/README.md#troubleshooting).

## 9. Reference

### Repo layout

| Folder | What | Read more |
|---|---|---|
| `backend/` | Python API: photo checks, classifier, job queue, phone test page | [`backend/README.md`](backend/README.md) |
| `generator/` | Our local 3D generator: Hunyuan3D-2, UniRig, COLMAP scans | [`generator/README.md`](generator/README.md) |
| `firebase/` | Firebase project: website, capture app, security rules | [`firebase/README.md`](firebase/README.md) (first-time setup guide) |
| `docs/API.md` | How the apps talk to the backend | [`docs/API.md`](docs/API.md) |
| `install/` | Install scripts for Linux, Windows and macOS | Part 4 |
| `papers/` | Our proposal and presentation | [`papers/README.md`](papers/README.md) |
| `images/` | Photos from our first tests, used in the deck | |

Project website: <https://senior-project-7c405.web.app>

### Papers

- [Project proposal (PDF)](papers/project-proposal.pdf)
- [Proposal presentation (PowerPoint)](papers/proposal-presentation.pptx), also on [Google Slides](https://docs.google.com/presentation/d/1xjPp4wiEjNlmCnTS_-x7akpRfttp9ZEmj9IWYrSSOcY/edit?usp=sharing)
- [Final presentation (PowerPoint)](papers/final-presentation.pptx) &ndash; current; see [`papers/README.md`](papers/README.md)

### Open-source pieces we build on

| What | Used for | License |
|---|---|---|
| [Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) (Tencent) | Shape and texture from photos | Tencent Hunyuan 3D 2.0 Community License: free for us; doesn't cover the EU, UK or South Korea |
| [UniRig](https://github.com/VAST-AI-Research/UniRig) (SIGGRAPH 2025) | Skeleton and skin weights | MIT |
| [COLMAP](https://colmap.github.io) / pycolmap | Measuring the object from photos | BSD |
| [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) (Small) | Depth for plain surfaces in scans | Apache 2.0 |
| [rembg](https://github.com/danielgatis/rembg) | Background removal | MIT |
| [Blender](https://www.blender.org) as a Python module | GLB to FBX conversion | GPL (used as a tool, not shipped) |
| Autodesk FBX SDK | Checking FBX exports | Autodesk license (optional, not shipped) |

### License

Our code is under the [MIT License](LICENSE). The models above keep their own licenses.
