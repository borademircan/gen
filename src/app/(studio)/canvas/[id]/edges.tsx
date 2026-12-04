"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow, type EdgeProps } from "@xyflow/react";
import { useState } from "react";

/**
 * A connection you can remove: hover it (or select it) and click the × at its middle.
 * Selecting it and pressing Delete still works too.
 */
function RemovableEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, selected }: EdgeProps) {
  const { deleteElements } = useReactFlow();
  const [hover, setHover] = useState(false);
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const show = hover || selected;

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={{ ...style, strokeWidth: show ? 3 : (style?.strokeWidth ?? 2) }} interactionWidth={0} />
      {/* A wide invisible stroke, so the thin line is easy to hover and click. */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={22} className="react-flow__edge-interaction" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} />
      <EdgeLabelRenderer>
        <button
          type="button"
          aria-label="Remove connection"
          title="Remove connection"
          onClick={() => void deleteElements({ edges: [{ id }] })}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          className={`nodrag nopan absolute flex size-6 items-center justify-center rounded-full border border-white/25 bg-neutral-900 text-sm leading-none text-white/80 shadow-lg transition-opacity hover:border-red-400 hover:bg-red-500 hover:text-white ${show ? "opacity-100" : "opacity-0"}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: show ? "all" : "none" }}
        >
          ×
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

export const EDGE_TYPES = { removable: RemovableEdge };
