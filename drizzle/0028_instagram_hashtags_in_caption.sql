-- Instagram's hashtags move into its caption (one paste-ready text): "a, #b" becomes "#a #b" on the caption's last line.
UPDATE "episodes" e
SET "captions" = jsonb_set(
  e."captions" #- '{instagram,hashtags}',
  '{instagram,caption}',
  to_jsonb(trim(concat_ws(E'\n\n', nullif(trim(coalesce(e."captions"->'instagram'->>'caption', '')), ''), nullif(h.tags, ''))))
)
FROM (
  SELECT "id", (
    SELECT string_agg('#' || regexp_replace(regexp_replace(trim(t), '^#', ''), '\s+', '', 'g'), ' ')
    FROM unnest(string_to_array("captions"->'instagram'->>'hashtags', ',')) AS t
    WHERE trim(t) NOT IN ('', '#')
  ) AS tags
  FROM "episodes"
  WHERE "captions"->'instagram' ? 'hashtags'
) h
WHERE e."id" = h."id";
