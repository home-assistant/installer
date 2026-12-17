import { html } from "lit";
import { formatList, formatListParts } from "../localization/localize.js";
import { driveModelLabel } from "./drive-selection.js";

/**
 * The drive's mounted volumes by the names the file manager shows, like
 * "T7 Shield and Backup".
 */
export function renderVolumeNames(volumes: readonly string[]) {
  return formatListParts([...volumes]).map((part) =>
    part.type === "element" ? html`<bdi>${part.value}</bdi>` : part.value
  );
}

/**
 * What the drive is called where it is shown: its volumes' names, which are
 * what people know it by, or without mounted volumes the device's own name.
 */
export function renderDriveTitle(
  name: string,
  volumes: readonly string[] | undefined
) {
  return volumes?.length ? renderVolumeNames(volumes) : name;
}

/** The same title as plain text, for a message that takes a string. */
export function driveTitleText(
  name: string,
  volumes: readonly string[] | undefined
): string {
  return volumes?.length ? formatList([...volumes]) : name;
}

/**
 * What the drive is, below its title. Under its volumes' names that is the
 * device's name, which would otherwise not show; under the device's name it
 * is its vendor and model, which are often what it is named from. When the
 * name is just those, as "Generic USB Flash Disk" often is, there is nothing
 * more to say, so it is empty rather than the name again.
 */
export function driveDescription(
  name: string | undefined,
  vendor: string | null | undefined,
  model: string | null | undefined,
  volumes: readonly string[] | undefined
): string {
  const label = driveModelLabel(vendor, model);
  if (volumes?.length) return name || label;
  return sameText(label, name) ? "" : label;
}

/** Whether two texts read the same, whatever their case and spacing. */
function sameText(a: string, b: string | undefined): boolean {
  const normalized = (text: string) =>
    text.trim().replace(/\s+/g, " ").toLowerCase();
  return !!b && normalized(a) === normalized(b);
}
