import { DIFFERENTIAL_CORPUS, type DifferentialCorpusName } from "./names";
import { buildG4Scenarios, buildMatrixScenarios } from "./route-matrix";
import { isTargetedSoCaseId } from "./so-pack";
import { buildGrid484Cases } from "./synthetic-grids";
import { buildUnitPolarityCases } from "./unit-polarity";

/** Route-grid and direct-grid row counts used by the scheduled run. Indices are `0 .. rows-1`. */
export const SCHEDULED_GRID_ROWS = 8000;

const CASE_ID_MAX = 120;

const matrixIds = new Set(buildMatrixScenarios().map((scenario) => scenario.id));
const g4Ids = new Set(buildG4Scenarios().map((scenario) => scenario.id));
const unitIds = new Set(buildUnitPolarityCases().map((item) => item.id));
const grid484Ids = new Set(buildGrid484Cases().map((item) => item.id));

// ow2.ts pushes "ow2:" + category + ":" + sequence. Categories are R, F, N, P, X.
const OW2_ID = /^ow2:[FNRPX]:(?:0|[1-9][0-9]{0,5})$/;
// blind-so.ts pushes "blind:" + citation label with whitespace removed + ":" + 0..2.
const BLIND_ID = /^blind:[A-Za-z0-9]{1,80}:[0-2]$/;
// so-pack.ts pushes "so:" + section_key. Keys are lowercase words separated by hyphens.
const SO_PACK_ID = /^so:[a-z0-9]+(?:-[a-z0-9]+)*$/;
// so-pack.ts pushes "cm:" + index + ":" + section_key.
const CORPUS_MATRIX_ID = /^cm:(?:0|[1-9][0-9]{0,5}):[a-z0-9]+(?:-[a-z0-9]+)*$/;

function indexedId(id: string, prefix: string, rows: number): boolean {
  if (!id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  if (!/^(?:0|[1-9][0-9]*)$/.test(rest)) return false;
  return Number(rest) < rows;
}

/** True when `id` is a shape the named corpus loader emits. */
export function isDifferentialCaseId(corpus: DifferentialCorpusName, id: string): boolean {
  if (id.length === 0 || id.length > CASE_ID_MAX) return false;
  switch (corpus) {
    case DIFFERENTIAL_CORPUS.ow2:
      return OW2_ID.test(id);
    case DIFFERENTIAL_CORPUS.matrix:
      return matrixIds.has(id);
    case DIFFERENTIAL_CORPUS.g4:
      return g4Ids.has(id);
    case DIFFERENTIAL_CORPUS.blind:
      return BLIND_ID.test(id);
    case DIFFERENTIAL_CORPUS.unit:
      return unitIds.has(id);
    case DIFFERENTIAL_CORPUS.grid:
      return indexedId(id, "grid:", SCHEDULED_GRID_ROWS);
    case DIFFERENTIAL_CORPUS.soPack:
      return SO_PACK_ID.test(id);
    case DIFFERENTIAL_CORPUS.targetedSo:
      return isTargetedSoCaseId(id);
    case DIFFERENTIAL_CORPUS.corpusMatrixV12:
      return CORPUS_MATRIX_ID.test(id);
    case DIFFERENTIAL_CORPUS.grid484:
      return grid484Ids.has(id);
    case DIFFERENTIAL_CORPUS.grid8000:
      return indexedId(id, "g8k:", SCHEDULED_GRID_ROWS);
    case DIFFERENTIAL_CORPUS.governingRole:
      return /^role:(?:0|[1-9][0-9]{0,5})$/.test(id);
    default:
      return false;
  }
}
