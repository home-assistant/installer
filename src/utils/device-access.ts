/**
 * Reaching Home Assistant on a device, where the installer found it or
 * without that, as the waiting step and the last step both explain.
 */
import { html } from "lit";
import { localize } from "../localization/localize.js";
import {
  renderExternalLink,
  type ExternalLinkOptions,
} from "./external-link.js";
import { HOME_ASSISTANT_HOST, homeAssistantUrl } from "./external-url.js";

/**
 * The name Home Assistant announces, as a link its sentence introduces. With
 * a port, the link and its text both carry it, for Home Assistant OS too old
 * to answer without one.
 */
export function renderAnnouncedName(port?: number) {
  const host = port ? `${HOME_ASSISTANT_HOST}:${port}` : HOME_ASSISTANT_HOST;
  // The sentence already says it opens in the browser
  return renderExternalLink(homeAssistantUrl(host), host, { hint: false });
}

/** Home Assistant at the address the installer found it at, by name */
export function renderHomeAssistantLink(
  ipAddress: string | undefined,
  options?: ExternalLinkOptions
) {
  return renderExternalLink(
    homeAssistantUrl(ipAddress),
    localize("common.device.home_assistant"),
    options
  );
}

/** `http://<IP address>`, for the address a router or display shows */
export function renderIpUrlPlaceholder() {
  return html`<code dir="ltr"
    >http://&lt;<bdi>${localize("common.device.ip_address")}</bdi>&gt;</code
  >`;
}
