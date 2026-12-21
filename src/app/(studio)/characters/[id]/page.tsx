import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { generationIdsForCharacter, getCharacter, MAX_PHOTOS, MAX_SEEDANCE_ASSETS, MIN_TRAINING_PHOTOS } from "@/lib/characters";
import { latestTraining, trainingCostMicros, trainingModel } from "@/lib/training";
import { EmptyState, Icon, IconLink, PageHeader, Section } from "@/components/ui";
import { AddPhotos } from "./add-photos";
import { SeedanceAssets } from "./seedance-assets";
import { TrainingPanel } from "./training-panel";
import { listGenerations } from "@/lib/generations";
import { GenerationCard } from "../../generation-card";
import { RefreshWhenDone } from "../../refresh-when-done";
import { DeleteCharacterButton } from "./delete-button";
import { PrivateToggle } from "../../private-toggle";

export default async function CharacterPage({ params }: PageProps<"/characters/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const c = await getCharacter(user, id);
  if (!c) notFound();
  const [ids, tModel, latest] = await Promise.all([generationIdsForCharacter(user, c.id), trainingModel(), latestTraining(c.id)]);
  const made = ids.length ? (await listGenerations({ ids, limit: ids.length })).filter((g) => g.kind !== "train") : [];
  const trainingOptions = tModel
    ? (tModel.capabilities.trainingSteps ?? []).map((steps) => ({ steps, costMicros: trainingCostMicros(tModel, steps) }))
    : [];
  const trainingRunning = latest && ["queued", "running", "finalizing"].includes(latest.status);

  return (
    <div className="space-y-(--space-section)">
      <PageHeader
        className="mb-0"
        eyebrow={
          <Link href="/characters" className="inline-flex items-center gap-1 hover:text-ink">
            <Icon name="back" className="size-3.5" />
            Characters
          </Link>
        }
        title={c.name}
        description={
          <>
            {c.description && <span className="block text-ink-soft">{c.description}</span>}
            <span className="block text-caption text-ink-faint">Permission confirmed {c.consentConfirmedAt.toLocaleDateString()}</span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-start gap-2">
            <IconLink href={`/image?character=${c.id}`} icon="image" label="Make an image" variant="primary" />
            <IconLink href={`/video?character=${c.id}`} icon="video" label="Make a video" />
            {c.createdBy === user.id && <PrivateToggle kind="character" id={c.id} isPrivate={Boolean(c.privateTo)} tip="top" />}
            <DeleteCharacterButton id={c.id} name={c.name} />
          </div>
        }
      />

      <Section title={`Reference photos (${c.photos.length})`}>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-10">
          {c.photos.map((p, i) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`${c.name}, photo ${i + 1}`} className="aspect-square w-full rounded-control border border-line object-cover" />
            </li>
          ))}
        </ul>
        <p className="text-caption text-ink-faint">The first 4 photos are sent with Nano Banana generations; training uses all of them.</p>
        <AddPhotos id={c.id} room={MAX_PHOTOS - c.photos.length} />
      </Section>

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

      <Section title={`Made with ${c.name}`}>
        {made.length === 0 && <EmptyState icon="image" title="Nothing yet." />}
        <RefreshWhenDone ids={made.filter((g) => g.status !== "succeeded" && g.status !== "failed").map((g) => g.id)} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {made.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </Section>
    </div>
  );
}
