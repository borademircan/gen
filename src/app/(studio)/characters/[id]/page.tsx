import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { generationIdsForCharacter, getCharacter, MAX_PHOTOS, MAX_SEEDANCE_ASSETS, MIN_TRAINING_PHOTOS } from "@/lib/characters";
import { latestTraining, trainingCostMicros, trainingModel } from "@/lib/training";
import { AddPhotos } from "./add-photos";
import { SeedanceAssets } from "./seedance-assets";
import { TrainingPanel } from "./training-panel";
import { listGenerations } from "@/lib/generations";
import { GenerationCard } from "../../generation-card";
import { RefreshWhenDone } from "../../refresh-when-done";
import { DeleteCharacterButton } from "./delete-button";

export default async function CharacterPage({ params }: PageProps<"/characters/[id]">) {
  await requireUser();
  const { id } = await params;
  const c = await getCharacter(id);
  if (!c) notFound();
  const [ids, tModel, latest] = await Promise.all([generationIdsForCharacter(c.id), trainingModel(), latestTraining(c.id)]);
  const made = ids.length ? (await listGenerations({ ids, limit: ids.length })).filter((g) => g.kind !== "train") : [];
  const trainingOptions = tModel
    ? (tModel.capabilities.trainingSteps ?? []).map((steps) => ({ steps, costMicros: trainingCostMicros(tModel, steps) }))
    : [];
  const trainingRunning = latest && ["queued", "running", "finalizing"].includes(latest.status);

  return (
    <div className="space-y-6">
      <Link href="/characters" className="text-sm text-white/60 hover:text-white">
        ← Characters
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">{c.name}</h2>
          {c.description && <p className="text-sm text-white/70">{c.description}</p>}
          <p className="text-xs text-white/40">
            Permission confirmed {c.consentConfirmedAt.toLocaleDateString()}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Link href={`/?character=${c.id}`} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black">
            Make an image
          </Link>
          <Link href={`/video?character=${c.id}`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
            Make a video
          </Link>
          <DeleteCharacterButton id={c.id} name={c.name} />
        </div>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-white/70">Reference photos ({c.photos.length})</h3>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-10">
          {c.photos.map((p, i) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`${c.name}, photo ${i + 1}`} className="aspect-square w-full rounded object-cover" />
            </li>
          ))}
        </ul>
        <p className="text-xs text-white/40">
          The first 4 photos are sent with Nano Banana generations; training uses all of them.
        </p>
        <AddPhotos id={c.id} room={MAX_PHOTOS - c.photos.length} />
      </section>

      <SeedanceAssets id={c.id} name={c.name} initial={c.seedanceAssetIds} max={MAX_SEEDANCE_ASSETS} />

      <TrainingPanel
        id={c.id}
        name={c.name}
        photoCount={c.photos.length}
        minPhotos={MIN_TRAINING_PHOTOS}
        options={trainingOptions}
        trained={c.loraTrainedAt && c.triggerWord ? { at: c.loraTrainedAt.toISOString(), triggerWord: c.triggerWord } : null}
        latest={latest ? { status: latest.status, error: latest.error } : null}
        subject={c.subject}
      />
      {trainingRunning && <RefreshWhenDone ids={[latest!.id]} />}

      <section className="space-y-3">
        <h3 className="text-sm font-medium text-white/70">Made with {c.name}</h3>
        {made.length === 0 && <p className="text-sm text-white/40">Nothing yet.</p>}
        <RefreshWhenDone ids={made.filter((g) => g.status !== "succeeded" && g.status !== "failed").map((g) => g.id)} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {made.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </section>
    </div>
  );
}
