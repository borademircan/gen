"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A 360° viewer for an equirectangular (2:1) image: the picture is painted inside a sphere and you
 * look around from its centre. Drag (mouse or touch) or the arrow keys to turn, scroll or pinch to
 * zoom. It turns slowly by itself until you touch it.
 */
export function PanoramaViewer({ src, className }: { src: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stop = () => {};
    let cancelled = false;
    void import("three").then((THREE) => {
      if (cancelled) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.touchAction = "none";
      renderer.domElement.style.cursor = "grab";
      renderer.domElement.tabIndex = 0;
      renderer.domElement.setAttribute("aria-label", "360° panorama: drag or use the arrow keys to look around, scroll to zoom");

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1100);
      const geometry = new THREE.SphereGeometry(500, 64, 32);
      geometry.scale(-1, 1, 1); // seen from inside
      const material = new THREE.MeshBasicMaterial();
      scene.add(new THREE.Mesh(geometry, material));
      new THREE.TextureLoader().load(
        src,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          material.map = t;
          material.needsUpdate = true;
        },
        undefined,
        () => setError("Couldn't load the image"),
      );

      let lon = 0;
      let lat = 0;
      let lastTouch = -Infinity;
      const pointers = new Map<number, { x: number; y: number }>();
      let pinch = 0;

      const size = () => {
        const w = el.clientWidth || 1;
        const h = el.clientHeight || 1;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(size);
      ro.observe(el);
      size();

      const zoom = (d: number) => {
        camera.fov = THREE.MathUtils.clamp(camera.fov + d, 30, 100);
        camera.updateProjectionMatrix();
      };
      const down = (e: PointerEvent) => {
        renderer.domElement.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        renderer.domElement.style.cursor = "grabbing";
        lastTouch = performance.now();
      };
      const move = (e: PointerEvent) => {
        const p = pointers.get(e.pointerId);
        if (!p) return;
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const before = Math.hypot(a.x - b.x, a.y - b.y);
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const [c, d] = [...pointers.values()];
          const after = Math.hypot(c.x - d.x, c.y - d.y);
          if (pinch) zoom((before - after) * 0.1);
          pinch = after;
        } else {
          const k = camera.fov / el.clientHeight; // degrees per pixel, so dragging feels the same at any zoom
          lon -= (e.clientX - p.x) * k;
          lat += (e.clientY - p.y) * k;
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }
        lastTouch = performance.now();
      };
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        pinch = 0;
        if (!pointers.size) renderer.domElement.style.cursor = "grab";
      };
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        zoom(e.deltaY * 0.05);
        lastTouch = performance.now();
      };
      const key = (e: KeyboardEvent) => {
        const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
        if (!step) return;
        e.preventDefault();
        lon += step[0];
        lat += step[1];
        lastTouch = performance.now();
      };
      const c = renderer.domElement;
      c.addEventListener("pointerdown", down);
      c.addEventListener("pointermove", move);
      c.addEventListener("pointerup", up);
      c.addEventListener("pointercancel", up);
      c.addEventListener("wheel", wheel, { passive: false });
      c.addEventListener("keydown", key);

      let last = performance.now();
      const target = new THREE.Vector3();
      renderer.setAnimationLoop((now) => {
        const dt = (now - last) / 1000;
        last = now;
        if (now - lastTouch > 4000 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) lon += dt * 3;
        lat = THREE.MathUtils.clamp(lat, -85, 85);
        const phi = THREE.MathUtils.degToRad(90 - lat);
        const theta = THREE.MathUtils.degToRad(lon);
        target.setFromSphericalCoords(1, phi, theta);
        camera.lookAt(target);
        renderer.render(scene, camera);
      });

      stop = () => {
        renderer.setAnimationLoop(null);
        ro.disconnect();
        c.removeEventListener("pointerdown", down);
        c.removeEventListener("pointermove", move);
        c.removeEventListener("pointerup", up);
        c.removeEventListener("pointercancel", up);
        c.removeEventListener("wheel", wheel);
        c.removeEventListener("keydown", key);
        material.map?.dispose();
        material.dispose();
        geometry.dispose();
        renderer.dispose();
        c.remove();
      };
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [src]);

  return (
    <div ref={host} className={className ?? "relative size-full"}>
      {error && <p className="absolute inset-0 flex items-center justify-center text-body text-ink-muted">{error}</p>}
    </div>
  );
}
