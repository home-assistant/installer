/**
 * Every page the installer links to, each written once so a guide never
 * appears under two spellings. Fixed destinations only: error text, paths
 * and credentials never enter these URLs.
 */

// Home Assistant's own guides
export const INSTALLATION_GUIDE_URL =
  "https://www.home-assistant.io/installation/";
export const INSTALLATION_TYPES_URL =
  "https://www.home-assistant.io/installation/#about-installation-types";
export const BACKUP_GUIDE_URL =
  "https://www.home-assistant.io/common-tasks/general/backups/";
export const RASPBERRY_PI_GUIDE_URL =
  "https://www.home-assistant.io/installation/raspberrypi/";
export const ODROID_GUIDE_URL =
  "https://www.home-assistant.io/installation/odroid/";
export const ODROID_START_UP_GUIDE_URL =
  "https://www.home-assistant.io/installation/odroid/#starting-up-your-odroid";
export const GENERIC_X86_GUIDE_URL =
  "https://www.home-assistant.io/installation/generic-x86-64/";
export const GENERIC_AARCH64_GUIDE_URL =
  "https://contributors.home-assistant.io/os/operating-system/generic/";
export const DOCKER_GUIDE_URL =
  "https://www.home-assistant.io/installation/linux#docker-compose";
export const LINUX_GUIDE_URL =
  "https://www.home-assistant.io/installation/linux";
export const WINDOWS_GUIDE_URL =
  "https://www.home-assistant.io/installation/windows";
export const SYNOLOGY_GUIDE_URL =
  "https://www.home-assistant.io/installation/alternative#synology-nas";
export const QNAP_GUIDE_URL =
  "https://www.home-assistant.io/installation/alternative#qnap-nas";

// Home Assistant hardware support articles
export const GREEN_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25162566451485";
/** The Green's button reset, for Home Assistant OS 13.1 or later */
export const GREEN_RESET_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25161225495837";
export const YELLOW_CM4_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25484982657309";
export const YELLOW_CM5_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25485061432093";
// Seating the CM4 in a Yellow kit, before the installer writes to it
export const YELLOW_CM4_KIT_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25298668266269";
// Getting a Yellow kit and its CM5 ready, before the installer writes to it
export const YELLOW_CM5_KIT_GUIDE_URL =
  "https://support.nabucasa.com/hc/en-us/articles/25606333033501";

export const RPIBOOT_URL = "https://github.com/raspberrypi/usbboot";
export const RPIBOOT_RELEASES_URL =
  "https://github.com/raspberrypi/usbboot/releases";
export const PROXMOX_DIRECTORY_STORAGE_URL =
  "https://pve.proxmox.com/pve-docs/pve-admin-guide.html#storage_directory";

export const OPEN_HOME_FOUNDATION_URL = "https://www.openhomefoundation.org/";
/**
 * Sends a phone to the companion app in its own store, or opens the app when installed.
 * The page redirects only with ?redirect, so visitors from a search engine can read it.
 */
export const COMPANION_APP_URL =
  "https://www.home-assistant.io/get-mobile-app/?redirect";
export const APP_STORE_URL =
  "https://apps.apple.com/app/home-assistant/id1099568401";
export const GOOGLE_PLAY_URL =
  "https://play.google.com/store/apps/details?id=io.homeassistant.companion.android";
