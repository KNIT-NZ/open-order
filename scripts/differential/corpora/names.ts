/** Corpus names emitted by the differential side worker, in report order. */
export const DIFFERENTIAL_CORPUS = {
  ow2: "ow2",
  matrix: "matrix",
  g4: "g4",
  blind: "blind",
  unit: "unit",
  grid: "grid",
  soPack: "so-pack",
  targetedSo: "targeted-so",
  corpusMatrixV12: "corpus-matrix-v1.2",
  grid484: "grid484",
  grid8000: "grid8000",
  governingRole: "governing-role-grid",
} as const;

export const DIFFERENTIAL_CORPORA = [
  DIFFERENTIAL_CORPUS.ow2,
  DIFFERENTIAL_CORPUS.matrix,
  DIFFERENTIAL_CORPUS.g4,
  DIFFERENTIAL_CORPUS.blind,
  DIFFERENTIAL_CORPUS.unit,
  DIFFERENTIAL_CORPUS.grid,
  DIFFERENTIAL_CORPUS.soPack,
  DIFFERENTIAL_CORPUS.targetedSo,
  DIFFERENTIAL_CORPUS.corpusMatrixV12,
  DIFFERENTIAL_CORPUS.grid484,
  DIFFERENTIAL_CORPUS.grid8000,
  DIFFERENTIAL_CORPUS.governingRole,
] as const;

export type DifferentialCorpusName = (typeof DIFFERENTIAL_CORPORA)[number];
