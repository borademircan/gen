"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { pageCanvas, type DesignDoc } from "@/lib/design-doc";
import { DesignView } from "./design-view";

/**
 * A design's page (the first unless `page` is given) drawn as large as fits its box (the box sets
 * the size; the design keeps its shape, centred).
 */
export function DesignThumb({ doc, images, className, page = 0 }: { doc: DesignDoc; images: Record<string, string>; className?: string; page?: number }) {
  const canvas = useMemo(() => pageCanvas(doc, page), [doc, page]);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.min(el.clientWidth / doc.width, el.clientHeight / doc.height));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc.width, doc.height]);

  return (
    <div ref={box} className="flex size-full items-center justify-center">
      {scale > 0 && <DesignView doc={canvas} images={images} scale={scale} className={className} />}
    </div>
  );
}
