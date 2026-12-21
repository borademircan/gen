/** Everything that can be made private: library results, uploaded pictures, and each kind of work. */
export const PRIVATE_KINDS = ["generation", "upload", "design", "studio", "three", "page", "board", "character", "avatar"] as const;
export type PrivateKind = (typeof PRIVATE_KINDS)[number];
