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
 * name already says those, as "Generic USB Flash Disk" often does, there is
 * nothing more to say, so it is empty rather than the name again. The name
 * may say more than the label: Linux names a drive "Kingston Kingston
 * DataTraveler" where the label drops the repeated vendor, and Windows can
 * split "ADATA USB Flash Drive" into vendor "USB" and model "Flash Drive".
 */
export function driveDescription(
  name: string | undefined,
  vendor: string | null | undefined,
  model: string | null | undefined,
  volumes: readonly string[] | undefined
): string {
  const label = driveModelLabel(vendor, model);
  if (volumes?.length) return name || label;
  return saysAlready(name, label) ? "" : label;
}

/**
 * Whether the text has the words of the part in it, whatever their case and
 * spacing, or is the part with its spaces left out, as Windows names some
 * drives "GenericSTORAGEDEVICEMultiCardReaderUSB".
 */
function saysAlready(text: string | undefined, part: string): boolean {
  if (!text) return false;
  const normalized = (words: string) =>
    ` ${words.trim().replace(/\s+/g, " ").toLowerCase()} `;
  const unspaced = (words: string) => words.replace(/\s+/g, "").toLowerCase();
  return (
    normalized(text).includes(normalized(part)) ||
    unspaced(text) === unspaced(part)
  );
}
