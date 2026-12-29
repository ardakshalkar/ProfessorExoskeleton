/**
 * Which driver a `storage` connection gets. The archive (`archive.ts`) and the
 * resolver (`resolve.ts`) ask here and never construct a driver themselves.
 */

import type { Connection } from "../connections/index.ts";
import type { Driver, DriverContext } from "./driver.ts";
import { FolderDriver } from "./folder.ts";

/**
 * The driver a connection names. S3 and rclone are their own backlog items
 * (STO-4, STO-8); until they land, asking for one says so rather than
 * pretending.
 */
export const driverFor = (connection: Connection, context: DriverContext = {}): Driver => {
  if (connection.type !== "storage") throw new Error(`${connection.name} is a ${connection.type} connection, not storage`);
  if (connection.driver === "folder") return FolderDriver.forConnection(connection, context);
  if (connection.driver === "s3" || connection.driver === "rclone") {
    throw new Error(
      `${connection.name} uses the ${connection.driver} driver, which is not built yet ` +
        `(BACKLOG E31 ${connection.driver === "s3" ? "STO-4" : "STO-8"}). A folder store works today.`,
    );
  }
  throw new Error(`${connection.name} names no driver`);
};
