import { html } from "lit";
import {
  formatListParts,
  localize,
  localizeContent,
} from "../localization/localize.js";

/**
 * The drive's mounted volumes by the names the file manager shows, like
 * "T7 Shield and Backup". The device name and path are often not what people
 * know their drive by, so this helps them tell which one they are erasing.
 */
export function renderVolumeNames(volumes: readonly string[]) {
  return formatListParts([...volumes]).map((part) =>
    part.type === "element" ? html`<bdi>${part.value}</bdi>` : part.value
  );
}

/** "Volumes: T7 Shield and Backup", or an empty string without volumes. */
export function renderDriveVolumes(volumes: readonly string[] | undefined) {
  return volumes?.length
    ? localizeContent("common.drive_volumes", {
        count: volumes.length,
        volumes: renderVolumeNames(volumes),
      })
    : "";
}

/** "Volume" or "Volumes", to label a list of them. */
export function volumesLabel(count: number): string {
  return localize("common.drive_volumes_label", { count });
}
