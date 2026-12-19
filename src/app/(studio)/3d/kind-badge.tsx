import { Icon, type IconName } from "@/components/ui";
import type { ThreePage } from "@/lib/three/pages";

const KINDS: Record<ThreePage["engine"], { label: string; icon: IconName }> = {
  three: { label: "three.js page", icon: "model" },
  panorama: { label: "Panorama", icon: "circle" },
  blender: { label: "Blender model", icon: "layers" },
};

/** What a 3D page is: a three.js page, a 360° panorama, or a Blender model. */
export function KindBadge({ engine }: { engine: ThreePage["engine"] }) {
  const k = KINDS[engine] ?? KINDS.three;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-chip border border-line px-2 py-0.5 text-micro text-ink-muted">
      <Icon name={k.icon} className="size-3" />
      {k.label}
    </span>
  );
}
