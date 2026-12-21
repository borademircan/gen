import { eq, isNull, or, type AnyColumn } from "drizzle-orm";

/** Only the person's id is needed to say what they may see. */
export type Viewer = { id: string };

/** Rows this person may see, by a table's private_to: everything not private, and their own private ones. */
export const seenBy = (privateTo: AnyColumn, viewer: Viewer) => or(isNull(privateTo), eq(privateTo, viewer.id));
