import type { DemoSource, DemoType, Game } from 'csdm/common/types/counter-strike';
import type { AnalysisStatusFilter } from 'csdm/common/types/analysis-status-filter';

export type DemosTableFilter = {
  // Recorder folder previews must neither extract archives nor persist unopened demos.
  readOnlyScan?: boolean;
  sources: DemoSource[];
  types: DemoType[];
  games: Game[];
  tagIds: string[];
  startDate: string | undefined;
  endDate: string | undefined;
  analysisStatus: AnalysisStatusFilter;
};
