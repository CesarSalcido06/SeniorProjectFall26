# Scanner update: Nov 6 to Dec 17, 2026

The same three objects as the [Nov 6 before-and-after test](#how-this-was-run) (water bottle, box, teardrop),
run again through the current code with the same photos and the same typed sizes, with "Rig it" turned on.
The only thing that changed between the two runs is the code. A printable version is in `report.pdf`.

## Results

Sizes were measured from the model files themselves.

| Object | Photos | Typed longest side | Nov 6 (mm) | Dec 17 (mm) | Dec 17 is made from | Dec 17 rig |
|---|---|---|---|---|---|---|
| Water bottle | 21 | 241.3 mm | 88.4 x 241.3 x 88.7 | 88.4 x 241.3 x 88.7 | Estimate: 100% AI, 0% measured | 3 bones, one closed piece |
| Box | 18 | 114.3 mm | 79.4 x 114.3 x 72.8, 4 pieces, not closed | 79.3 x 114.3 x 72.8, 3 pieces, not closed | Measured: 54.5% measured, 8.7% outline, 8.6% AI depth, 28.2% AI fill | 6 bones on a rebuilt copy: one closed, textured piece, 79.0 x 114.4 x 73.1 |
| Teardrop | 9 | 88.9 mm | 50.0 x 88.9 x 50.0 | 50.0 x 88.9 x 50.0 | Estimate: 100% AI, 0% measured | 6 bones, one closed piece |

Time on the team PC (RTX 3060), scan plus rig: bottle 4 min, box 16 min, teardrop 5 min.
On Nov 6 none of these could be rigged: rigging only worked on quick models.

Every rigged file passed Autodesk's FBX checker (`generator/tools/check_fbx.py`): a texture, the bones
above, and every vertex weighted.

## What changed since Nov 6

**Scans can be rigged.**
- A measured scan is full of small cracks and stores its colors per point. A rig tears that kind of
  surface, and Unity shows it gray. So before rigging, `generator/tools/game_ready.py` rebuilds the scan
  as one closed piece of about 40,000 faces, with a texture.
- On the box, that copy is 79.0 x 114.4 x 73.1 mm against the scan's 79.3 x 114.3 x 72.8.
- On a rendered figurine of known shape, the copy's volume matched the true volume (127.8 cm³), and 95% of
  its surface was within 2.3 mm of the true surface.
- `model.glb` stays the measured scan. The rebuilt copy is for animating, not measuring.
- Estimates are already one closed piece, so they're rigged as they are.

**Rigging works on simple shapes.** UniRig crashed whenever it made a skeleton with fewer than 4 bones,
which is what the bottle got. It now uses at most as many bones as there are. `generator/setup.sh`
applies the fix, so every install gets it.

**The capture site is live**, at https://senior-project-7c405.web.app/capture/.
- Phones send photos to Firebase, and the team PC picks the jobs up, runs them, and sends the files back.
- Quick models, accurate scans and "Rig it" all work from the site.

**The phone page was rebuilt.**
- Photos are shrunk on the phone before uploading. Full-size phone photos made the page run out of memory.
- A quick model needs all four sides (front, left, back, right). Each side has its own Take and Choose
  buttons and a preview. The Firebase rules refuse a job without all four.
- The page warns when it's opened inside an app's built-in browser. It also warns when the phone is
  holding an old copy of the page, and the page is no longer cached.

**Fixes on the team PC.**
- Four-photo jobs ran out of graphics memory loading the texture model. The shape model is now freed first.
- The scanner (COLMAP) crashed twice on Dec 17 on photos that then scanned fine. It now retries once by
  itself and keeps the crashed run's log.
- From Dec 4: photos sent in pieces no longer get split into separate jobs, small pieces are measured
  from full-resolution crops, and there are install scripts for Linux, Windows and macOS.

**Tests:** 41 pass, including the Firebase ones run against the local emulators (32 passed on Nov 6).

**First real phone test.** A classmate photographed a Miffy figurine with a Galaxy S24 through the live
site, and got a textured model with 10 bones back in about 3.5 minutes. The photos and renders are in
[`docs/images/miffy-test`](../../images/miffy-test) and described in the main README. Daniel then sent two quick models from his phone: a 3D-printed ghost, which came out
well, and a toy taxi, whose shape is right but whose chrome came out purple-blue
([`docs/images/ghost-test`](../../images/ghost-test), [`docs/images/taxi-test`](../../images/taxi-test)).

## What it doesn't show yet

- **The bottle and teardrop are still AI estimates.** These are the same photos as on Nov 6, and they
  don't go all the way around the object, so the result can't change. Only the typed length is real. A
  re-shoot (object still, phone moving around it, 30 to 50 photos) still hasn't been tried. The bottle's
  strap is still missing.
- **The box's measured share went from 56.0% to 54.5%.** 2 of its 18 photos didn't agree with the rest
  and weren't used. The scanner suggests 30 to 50 photos.
- **The measured box still has cracks** (3 pieces, not closed). Only the rigged copy is solid.
- **Rigging a box or a bottle is only a demonstration.** The bones run straight up the middle. It shows
  the rig step works on any shape, not that a box should move.
- **There's still no real-world accuracy number.** The box's width and depth still need a ruler check
  against 79.3 x 72.8 mm.
- **The scanner crash isn't explained.** It hit 2 of the full scans run on Dec 17. The retry covers it, but
  a crashed scan takes twice as long.
- **A scan holds the team PC for up to about 25 minutes,** and quick models sent from the site wait
  behind it.

## Pictures

Each picture shows the Nov 6 model on top, the Dec 17 model in the middle (front, side, back, below), and
the Dec 17 rigged model at the bottom with its bones drawn in orange. Both top rows use the same scale.
In the box renders, the dark patches are cracks in the measured surface.

![Box](box.jpg)
![Water bottle](bottle.jpg)
![Teardrop](teardrop.jpg)

The bottle again, with 4 of its 21 photos above the Nov 6 and Dec 17 models: ![Water bottle with photos](bottle-with-photos.jpg)

## How this was run

The Nov 6 photos and models are in the shared folder `SeniorProject/scan-test-report-2026-11-06`. Each
object's photos were uploaded in the same order through the backend's scan API, with the same typed
longest side and `rig=true`. The Dec 17 job ids are bottle `9ae4ed021b57`, box `225c6b58a930` and teardrop
`96481a24232e`. The bottle's first rig attempt hit the bone-count crash above, and it was rigged again
after the fix.
