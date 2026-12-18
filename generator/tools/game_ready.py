"""Makes a clean copy of a scan for rigging and games: one closed surface, fewer faces, and a texture.

A measured scan is stitched from patches, so it has small holes, loose bits and colors stored per point. That's
fine for measuring, but a skeleton pulls the holes open, and Unity's standard materials don't show per-point colors.
The scan's own model.glb isn't changed.

Usage: .venv/bin/python tools/game_ready.py scan.glb game.glb [--bridge work/bridge.glb --open-space work/open_space.npz] [--faces 40000] [--texture 2048]
"""
import argparse

import numpy as np
import pymeshlab
import trimesh
import xatlas
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree
from skimage import measure

CELLS = 256  # grid steps along the longest side (about 0.5 mm on a 12 cm figurine)

# Spots inside a cracked scan still see out through the cracks in a few directions. Tested on a 12 cm doll with a
# known shape and on the carton scan: 0.22 matched the doll's true volume, 0.15 started eating into the carton.
MAX_OPEN = 0.25


def load(path: str) -> trimesh.Trimesh:
    loaded = trimesh.load(path, process=False)
    return loaded.to_geometry() if isinstance(loaded, trimesh.Scene) else loaded


def openness(surface: np.ndarray) -> np.ndarray:
    """For every grid spot, the share of 26 directions that leave the grid without hitting the surface."""
    total = np.zeros(surface.shape, np.uint8)
    for step in np.ndindex(3, 3, 3):
        step = np.array(step) - 1
        if not step.any():
            continue
        axis = int(np.flatnonzero(step)[0])
        sideways = [d for d in range(3) if d != axis]
        blocked = np.moveaxis(surface, axis, 0).copy()
        order = range(len(blocked) - 2, -1, -1) if step[axis] > 0 else range(1, len(blocked))
        for i in order:  # each layer is blocked where the next layer along this direction is
            ahead = blocked[i + step[axis]]
            blocked[i] |= np.roll(ahead, (-step[sideways[0]], -step[sideways[1]]), (0, 1))
        total += ~np.moveaxis(blocked, 0, axis)
    return total / 26


def closed_surface(mesh: trimesh.Trimesh, bridge: trimesh.Trimesh | None = None, open_space=None) -> trimesh.Trimesh:
    """Rebuilds the outside of the mesh on a grid, so gaps get bridged and everything inside becomes solid.

    bridge is the scanner's own rough closed surface. It's only used across gaps too wide to bridge otherwise.
    open_space marks where the cameras saw past the piece (both come from scan_fill.py, save_for_rigging).
    """
    low, longest = mesh.bounds[0], mesh.extents.max()
    cell = longest / CELLS
    pad = 14
    shape = np.ceil(mesh.extents / cell).astype(int) + 2 * pad + 1
    points = trimesh.sample.sample_surface(mesh, 3_000_000, seed=0)[0]
    across, gap = np.empty((0, 3)), np.empty(0)
    if bridge is not None:
        across = trimesh.sample.sample_surface(bridge, 3_000_000, seed=0)[0]
        across = np.clip(across, low, mesh.bounds[1])  # it overshoots the measured size a little
        gap = cKDTree(points).query(across, workers=-1)[0]
    if not (np.abs(points) < 1e6).all() or not (np.abs(across) < 1e6).all():
        raise SystemExit("The model has broken coordinates.")

    def solid_with(extra: np.ndarray, reach: float) -> np.ndarray:
        """Thickens the surface by `reach` cells so small gaps close, fills what's enclosed, then shaves it back off."""
        empty = np.ones(shape, bool)
        for group in (points, extra):
            empty[tuple(np.round((group - low) / cell).astype(int).T + pad)] = False
        outside, _ = ndimage.label(ndimage.distance_transform_edt(empty) > reach)
        return ndimage.distance_transform_edt(outside != outside[0, 0, 0]) - reach

    # Gaps too wide for that leave a hollow shell, so then the bridge comes in, and after that more thickness
    tries = [(across[:0], 1.5), (across[gap > 1.5 * cell], 1.5), (across[gap > 1.5 * cell], 4), (across[gap > 1.5 * cell], 9)]
    full = np.count_nonzero(solid_with(*tries[-1]) > 0)
    for extra, reach in tries:
        solid = solid_with(extra, reach)
        if np.count_nonzero(solid > 0) >= 0.75 * full:
            break

    # The bridge also cuts across real openings, like the space behind a neck. Carve those back out, but never
    # within a step or two of surface the scan has.
    if open_space is not None and len(extra):
        spots = np.argwhere(solid > 0)
        places = (spots - pad) * cell + low
        index = np.round((places - open_space["low"]) / open_space["cell"]).astype(int)
        index = np.clip(index, 0, np.array(open_space["seen"].shape) - 1)
        surface = np.zeros(shape, bool)
        surface[tuple(np.round((points - low) / cell).astype(int).T + pad)] = True
        seen = open_space["seen"][tuple(index.T)]
        # Where no outline shows it, a spot that's open in many directions isn't inside the piece either
        wide_open = openness(ndimage.binary_dilation(surface))[tuple(spots.T)] > MAX_OPEN
        near_scan = np.zeros(len(spots), bool)
        near_scan[seen | wide_open] = cKDTree(points).query(
            places[seen | wide_open], distance_upper_bound=2 * cell, workers=-1)[0] <= 2 * cell
        before = solid > 0
        kept = before
        # Carving must never cut the piece in two: a thin neck once came out as a loose head (Dec 17, 2026).
        # If it would, carve less: first only what the outlines show, then nothing.
        for carve in (seen | wide_open, seen):
            trial = before.copy()
            trial[tuple(spots[carve & ~near_scan].T)] = False
            # No slivers where the carving stopped, and no bubbles inside
            trial = ndimage.binary_fill_holes(ndimage.binary_opening(trial, iterations=2))
            parts, count = ndimage.label(trial)
            sizes = np.bincount(parts.ravel())[1:]
            if count and sizes.max() >= 0.97 * sizes.sum():
                kept = trial
                break
        solid = np.where(kept, np.maximum(solid, 1), -1)
    parts, count = ndimage.label(solid > 0)
    if count > 1:  # drop specks floating next to the piece
        biggest = np.bincount(parts.ravel())[1:].argmax() + 1
        solid[(parts != biggest) & (parts > 0)] = -1

    vertices, faces, _, _ = measure.marching_cubes(ndimage.gaussian_filter(solid.astype(np.float32), 0.8), 0)
    closed = trimesh.Trimesh((vertices - pad) * cell + low, faces, process=True)
    if closed.volume < 0:
        closed.invert()
    closed = max(closed.split(only_watertight=False), key=lambda part: len(part.faces))

    # Pull it back onto the scan where the scan is close by. Moving only part of the way, and smoothing the moves
    # themselves, keeps neighbors from landing on the same point, which would fold the surface or leave spikes.
    tree = cKDTree(points)
    links = trimesh.smoothing.laplacian_calculation(closed)
    for _ in range(4):
        gap, nearest = tree.query(closed.vertices, distance_upper_bound=2 * cell, workers=-1)
        near = gap < 2 * cell
        move = np.zeros_like(closed.vertices)
        move[near] = points[nearest[near]] - closed.vertices[near]
        for _ in range(3):
            move = links @ move
        closed.vertices = closed.vertices + 0.7 * move
    return closed


def fewer_faces(mesh: trimesh.Trimesh, target: int) -> trimesh.Trimesh:
    if len(mesh.faces) <= target:
        return mesh
    work = pymeshlab.MeshSet()
    work.add_mesh(pymeshlab.Mesh(mesh.vertices, mesh.faces))
    # optimalplacement puts merged points where the math likes best, which can be far off on flat areas
    work.meshing_decimation_quadric_edge_collapse(targetfacenum=target, preservenormal=True, preservetopology=True,
                                                  planarquadric=True, qualitythr=0.5)
    small = work.current_mesh()
    return trimesh.Trimesh(small.vertex_matrix(), small.face_matrix(), process=True)


def painted(mesh: trimesh.Trimesh, scan: trimesh.Trimesh, size: int) -> trimesh.Trimesh:
    """Unwraps the mesh and fills a texture with the scan's nearest colors."""
    source, faces, uv = xatlas.parametrize(mesh.vertices, mesh.faces)
    corners, pixels = mesh.vertices[source][faces], uv[faces] * size - 0.5
    where = np.zeros((size, size, 3), np.float32)
    filled = np.zeros((size, size), bool)
    for corner, pixel in zip(corners, pixels):
        x0, y0 = np.maximum(np.floor(pixel.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(pixel.max(0)).astype(int) + 1, size)
        a, b, c = pixel
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-12:
            continue
        x, y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
        v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area
        w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area
        inside = (v >= -1e-4) & (w >= -1e-4) & (v + w <= 1 + 1e-4)
        spot = corner[0] + v[inside, None] * (corner[1] - corner[0]) + w[inside, None] * (corner[2] - corner[0])
        where[y[inside], x[inside]] = spot
        filled[y[inside], x[inside]] = True

    # Blend the few closest scan points, so the texture doesn't look blocky up close
    colors = np.asarray(scan.visual.vertex_colors)[:, :3].astype(np.float32)
    gap, nearest = cKDTree(scan.vertices).query(where[filled], k=4, workers=-1)
    weight = 1 / (gap + scan.extents.max() * 1e-4) ** 2
    texture = np.zeros((size, size, 3), np.uint8)
    texture[filled] = np.round((colors[nearest] * weight[..., None]).sum(1) / weight.sum(1, keepdims=True))
    # Spread colors past the edges of each island, or the seams show up as dark lines
    _, (row, column) = ndimage.distance_transform_edt(~filled, return_indices=True)
    image = Image.fromarray(texture[row, column][::-1])

    material = trimesh.visual.material.PBRMaterial(baseColorTexture=image, metallicFactor=0.0, roughnessFactor=0.8)
    return trimesh.Trimesh(mesh.vertices[source], faces, process=False,
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=material))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("scan")
    parser.add_argument("out")
    parser.add_argument("--bridge", help="the scanner's work/bridge.glb")
    parser.add_argument("--open-space", help="the scanner's work/open_space.npz")
    parser.add_argument("--faces", type=int, default=40_000)
    parser.add_argument("--texture", type=int, default=2048)
    args = parser.parse_args()
    scan = load(args.scan)
    bridge = None
    if args.bridge:
        bridge = load(args.bridge)
    open_space = dict(np.load(args.open_space)) if args.open_space else None
    closed = fewer_faces(closed_surface(scan, bridge, open_space), args.faces)
    # A wrong size means something went wrong along the way. Better to stop than to hand out a bad model.
    off = np.abs(closed.extents - scan.extents).max() / scan.extents.max()
    if not off < 0.03:
        raise SystemExit(f"The cleaned model came out {off:.0%} off the scan's size.")
    if not closed.is_watertight:
        print("warning: the cleaned model still has open edges")
    painted(closed, scan, args.texture).export(args.out)
    print(f"faces={len(closed.faces)} closed={closed.is_watertight} pieces={closed.body_count} size={closed.extents}")


if __name__ == "__main__":
    main()
