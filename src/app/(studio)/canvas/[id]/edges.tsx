"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow, type EdgeProps } from "@xyflow/react";
import { useState } from "react";
import { EDGE_COLOR, Icon } from "@/components/ui";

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
      {/* Thin curves in the source port's colour (set by the editor); the accent when selected or hovered. */}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ ...style, stroke: show ? EDGE_COLOR.active : (style?.stroke ?? EDGE_COLOR.idle), strokeWidth: show ? 2.5 : 1.5 }}
        interactionWidth={0}
      />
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
          className={`glass-3 nodrag nopan absolute flex size-6 items-center justify-center rounded-full text-ink-soft transition-[opacity,background-color,color] duration-(--dur-fast) hover:border-danger/40 hover:bg-danger-soft hover:text-danger ${show ? "opacity-100" : "opacity-0"}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: show ? "all" : "none" }}
        >
          <Icon name="x" className="size-3" />
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

export const EDGE_TYPES = { removable: RemovableEdge };
