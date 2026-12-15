import { listDemoFiles } from 'csdm/node/demo/find-demos-in-folders';
import { getSettings } from 'csdm/node/settings/get-settings';
import { getDemoChecksumFromDemoPath } from 'csdm/node/demo/get-demo-checksum-from-demo-path';
import { getDemoFromFilePath } from 'csdm/node/demo/get-demo-from-file-path';
import type { Demo } from 'csdm/common/types/demo';
import { fetchDemosByFilePaths } from 'csdm/node/database/demos/fetch-demos-by-file-paths';
import { fetchDemoTimings } from './fetch-demo-timings';
import { insertDemos } from 'csdm/node/database/demos/insert-demos';
import { getDemosFilePathsToLoad } from 'csdm/node/demo/get-demos-file-paths-to-load';
import { fetchChecksumTags } from 'csdm/node/database/tags/fetch-checksum-tags';
import { fetchComments } from 'csdm/node/database/comments/fetch-comments';
import { getErrorCodeFromError } from 'csdm/server/get-error-code-from-error';
import type { DemosTableFilter } from 'csdm/node/database/demos/demos-table-filter';
import { LoadDemosStep, type LoadDemosProgress } from 'csdm/common/types/load-demos-progress';

function applyFilters(filter: DemosTableFilter, demos: Demo[]) {
  const startDate = filter.startDate !== undefined ? new Date(filter.startDate) : undefined;
  const endDate = filter.endDate !== undefined ? new Date(filter.endDate) : undefined;
  const filteredDemos = demos.filter((demo) => {
    let dateMatch = true;
    let tagsMatch = true;
    let sourceMatch = true;
    let gameMatch = true;
    if (startDate !== undefined && endDate !== undefined) {
      const date = new Date(demo.date);
      if (date < startDate || date > endDate) {
        dateMatch = false;
      }
    }

    if (filter.tagIds.length > 0) {
      tagsMatch = filter.tagIds.some((tagId) => {
        return demo.tagIds.includes(tagId);
      });
    }

    if (filter.sources.length > 0) {
      sourceMatch = filter.sources.includes(demo.source);
    }

    if (filter.types.length > 0) {
      sourceMatch = filter.types.includes(demo.type);
    }

    if (filter.games.length > 0) {
      gameMatch = filter.games.includes(demo.game);
    }

    return dateMatch && tagsMatch && sourceMatch && gameMatch;
  });

  return filteredDemos;
}

type Options = {
  onProgress: (progress: LoadDemosProgress) => void;
};

export async function fetchDemosTable(filter: DemosTableFilter, { onProgress }: Options) {
  try {
    const filePaths = filter.readOnlyScan
      ? await listDemoFiles((await getSettings()).folders)
      : await getDemosFilePathsToLoad({
          onScanArchivesProgress: (scannedArchiveNumber, archiveCount) => {
            onProgress({
              step: LoadDemosStep.ScanningArchives,
              current: scannedArchiveNumber,
              total: archiveCount,
            });
          },
          onExtractDemosProgress: (extractingDemoNumber, demoToExtractCount) => {
            onProgress({
              step: LoadDemosStep.ExtractingArchives,
              current: extractingDemoNumber,
              total: demoToExtractCount,
            });
          },
        });
    const demosInDatabase = await fetchDemosByFilePaths(filePaths);
    const tags = await fetchChecksumTags();
    const comments = await fetchComments();

    onProgress({ step: LoadDemosStep.LoadingDemos, current: 0, total: filePaths.length });

    const demosToInsert: Demo[] = [];
    const demos: Demo[] = [];
    for (let i = 0; i < filePaths.length; i++) {
      const filePath = filePaths[i];
      onProgress({ step: LoadDemosStep.LoadingDemos, current: i + 1, total: filePaths.length });

      try {
        const checksum = await getDemoChecksumFromDemoPath(filePath);
        const demoInDatabase = demosInDatabase.find((demo) => demo.filePath === filePath && demo.checksum === checksum);
        if (demoInDatabase !== undefined) {
          demos.push(demoInDatabase);
          continue;
        }

        const demo = await getDemoFromFilePath(filePath);
        demo.tagIds = tags
          .filter((row) => {
            return row.checksum === demo.checksum;
          })
          .map((row) => String(row.tag_id));

        const demoComment = comments.find((row) => {
          return row.checksum === demo.checksum;
        });
        if (demoComment !== undefined) {
          demo.comment = demoComment.comment;
        }

        demosToInsert.push(demo);
        demos.push(demo);
      } catch (error) {
        logger.error(`Error while loading demo ${filePath}`);
        logger.error(error);
      }
    }

    if (!filter.readOnlyScan && demosToInsert.length > 0) {
      await insertDemos(demosToInsert);
    }

    const filteredDemos = applyFilters(filter, demos);
    if (filter.readOnlyScan) {
      const missing = filteredDemos.filter((demo) => !(demo.tickCount > 0));
      if (missing.length) {
        const timings = await fetchDemoTimings([...new Set(missing.map((d) => d.checksum))]);
        for (const demo of missing) {
          const timing = timings.get(demo.checksum);
          if (!timing) continue;
          demo.tickCount = timing.tickCount;
          if (timing.tickrate > 0) demo.tickrate = timing.tickrate;
        }
      }
    }
    return filteredDemos;
  } catch (error) {
    logger.error('Error while loading demos');
    logger.error(error);
    const errorCode = getErrorCodeFromError(error);
    throw errorCode;
  }
}
