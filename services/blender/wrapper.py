"""Runs inside Blender (blender -b --factory-startup --python wrapper.py).

Reads JOB_DIR/scene.py (the script Claude wrote), runs it on an empty scene, then:
  - adds a camera, light or sky only if the script made none,
  - renders JOB_DIR/render.png with Cycles on the CPU (WIDTH x HEIGHT, SAMPLES, denoised),
  - exports JOB_DIR/model.glb,
  - writes JOB_DIR/result.json: {"ok", "error", "triangles", "objects"}.
"""

import json
import math
import os
import traceback

import bpy
from mathutils import Vector

JOB = os.environ["JOB_DIR"]
WIDTH = int(os.environ.get("WIDTH", "960"))
HEIGHT = int(os.environ.get("HEIGHT", "540"))
SAMPLES = int(os.environ.get("SAMPLES", "32"))
RENDER = os.environ.get("RENDER", "1") == "1"


def done(result):
    with open(os.path.join(JOB, "result.json"), "w") as f:
        json.dump(result, f)


def empty_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for block in list(coll):
            coll.remove(block)


def bounds():
    lo, hi = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
    found = False
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH":
            continue
        for corner in ob.bound_box:
            p = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, p))
            hi = Vector(map(max, hi, p))
            found = True
    return (lo, hi) if found else (Vector((-1, -1, 0)), Vector((1, 1, 2)))


def ensure_camera_and_light(scene):
    lo, hi = bounds()
    centre = (lo + hi) / 2
    size = max((hi - lo).length, 0.1)
    if scene.camera is None:
        cams = [o for o in scene.objects if o.type == "CAMERA"]
        if cams:
            scene.camera = cams[0]
        else:
            cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
            scene.collection.objects.link(cam)
            cam.location = centre + Vector((size * 0.9, -size * 1.2, size * 0.6))
            cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
            scene.camera = cam
    if not any(o.type == "LIGHT" for o in scene.objects) and scene.world is None:
        sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
        sun.data.energy = 3
        sun.rotation_euler = (math.radians(50), 0, math.radians(30))
        scene.collection.objects.link(sun)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
        scene.world.use_nodes = True
        bg = scene.world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.6, 0.7, 0.85, 1)
            bg.inputs[1].default_value = 0.6


def triangles(scene):
    deps = bpy.context.evaluated_depsgraph_get()
    total = 0
    for ob in scene.objects:
        if ob.type != "MESH":
            continue
        ev = ob.evaluated_get(deps)
        mesh = ev.to_mesh()
        total += sum(len(p.vertices) - 2 for p in mesh.polygons)
        ev.to_mesh_clear()
    return total


def main():
    empty_scene()
    src = open(os.path.join(JOB, "scene.py")).read()
    try:
        exec(compile(src, "scene.py", "exec"), {"__name__": "__main__", "bpy": bpy})
    except Exception:
        done({"ok": False, "error": traceback.format_exc(limit=6)[-3000:]})
        return
    scene = bpy.context.scene
    ensure_camera_and_light(scene)
    result = {"ok": True, "error": None, "objects": len(scene.objects), "triangles": triangles(scene)}

    if RENDER:
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = SAMPLES
        scene.cycles.use_denoising = True
        scene.render.resolution_x = WIDTH
        scene.render.resolution_y = HEIGHT
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = os.path.join(JOB, "render.png")
        try:
            bpy.ops.render.render(write_still=True)
        except Exception:
            result["render_error"] = traceback.format_exc(limit=3)[-1500:]

    try:
        bpy.ops.export_scene.gltf(
            filepath=os.path.join(JOB, "model.glb"),
            export_format="GLB",
            export_apply=True,
            export_cameras=True,  # the viewer starts from the render's camera
            export_lights=False,
            use_visible=True,
        )
    except Exception:
        result["export_error"] = traceback.format_exc(limit=3)[-1500:]
    done(result)


main()
