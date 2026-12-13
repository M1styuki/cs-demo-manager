import { destroyDatabaseConnection } from 'csdm/node/database/database';

import { stopEmbeddedPostgreSqlIfUnused } from 'csdm/server/stop-embedded-postgresql-if-unused';

export async function disconnectDatabaseConnectionHandler() {
  // Stop the embedded database even if the connection pool fails to close.
  // The first error is reported once everything has been released.
  let firstError: unknown;

  try {
    await destroyDatabaseConnection();
  } catch (error) {
    logger.error('Error while closing the database connection');
    logger.error(error);
    firstError = error;
  }

  try {
    await stopEmbeddedPostgreSqlIfUnused();
  } catch (error) {
    logger.error('Error while stopping the embedded database server');
    logger.error(error);
    firstError ??= error;
  }

  if (firstError !== undefined) {
    throw firstError instanceof Error ? firstError.message : 'Unknown error';
  }
}
