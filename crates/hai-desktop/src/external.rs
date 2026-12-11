//! Opening web pages and folders in the user's own apps.

use std::ffi::OsStr;

use crate::command_error::CommandError;

/// Opens a web page in the default browser.
#[tauri::command]
pub async fn open_url(url: String) -> Result<(), CommandError> {
    let url = web_url(&url)?;
    open(url.as_str()).map_err(|_| CommandError::new("io", "Could not open the browser.", false))
}

fn web_url(url: &str) -> Result<tauri::Url, CommandError> {
    tauri::Url::parse(url)
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"))
        .ok_or_else(|| CommandError::new("invalid_url", "Only web pages open here.", false))
}

/// Opens a page or folder with the app the user picked for it.
pub fn open(target: impl AsRef<OsStr>) -> std::io::Result<()> {
    #[cfg(target_os = "linux")]
    if let Some(env) = appimage::SESSION_ENV.get() {
        return appimage::launch(open::commands(target), env);
    }
    open::that_detached(target)
}

#[cfg(target_os = "linux")]
pub use appimage::remember_session_env;

/// The AppImage points LD_LIBRARY_PATH, PATH and the GTK, GIO and Python
/// variables at its own copies, built for an older system. A browser or file
/// manager started with them loads those copies and fails, so the apps the
/// installer starts get the environment the session started it with. Tauri's
/// opener plugin passes the AppImage's environment on:
/// https://github.com/tauri-apps/tauri/pull/15804#issuecomment-5163467161
#[cfg(target_os = "linux")]
mod appimage {
    use std::ffi::{OsStr, OsString};
    use std::os::unix::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, ExitStatus, Stdio};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    pub(super) static SESSION_ENV: OnceLock<Vec<(OsString, OsString)>> = OnceLock::new();

    /// Set for this AppImage by its runtime and the GTK hook: another app would take
    /// itself for this AppImage, or be forced into Adwaita.
    const APPIMAGE_VARS: &[&str] = &["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GTK_THEME"];

    /// Call before anything changes the environment.
    pub fn remember_session_env() {
        let Some(appdir) = std::env::var_os("APPDIR").filter(|dir| !dir.is_empty()) else {
            return;
        };
        let appdir = PathBuf::from(appdir);
        // AppRun resolves the symlinks APPDIR keeps, so its entries can name the folder differently
        let canonical = std::fs::canonicalize(&appdir).unwrap_or_else(|_| appdir.clone());
        let roots = [appdir, canonical];
        // An APPDIR inherited from another AppImage is not ours to strip
        let ours =
            std::env::current_exe().is_ok_and(|exe| roots.iter().any(|root| exe.starts_with(root)));
        if ours {
            let _ = SESSION_ENV.set(session_env(std::env::vars_os(), &roots));
        }
    }

    /// Each variable without its entries in the AppImage; a variable left empty
    /// or only meant for the AppImage is dropped, and any other is kept exactly.
    pub(super) fn session_env(
        vars: impl IntoIterator<Item = (OsString, OsString)>,
        roots: &[PathBuf],
    ) -> Vec<(OsString, OsString)> {
        let bundled = |entry: &Path| roots.iter().any(|root| entry.starts_with(root));
        vars.into_iter()
            .filter_map(|(name, value)| {
                if name
                    .to_str()
                    .is_some_and(|name| APPIMAGE_VARS.contains(&name))
                {
                    return None;
                }
                if !std::env::split_paths(&value).any(|entry| bundled(&entry)) {
                    return Some((name, value));
                }
                // Empty entries are left by the AppImage appending to an unset
                // variable, and would mean the current folder
                let kept: Vec<_> = std::env::split_paths(&value)
                    .filter(|entry| !entry.as_os_str().is_empty() && !bundled(entry))
                    .collect();
                if kept.is_empty() {
                    return None;
                }
                std::env::join_paths(kept).ok().map(|value| (name, value))
            })
            .collect()
    }

    /// How long a launcher has to fail before it counts as started, as in `open`
    const LAUNCH_CHECK: Duration = Duration::from_millis(250);

    /// Starts the first launcher that doesn't fail at once, like `open::that_detached`.
    pub(super) fn launch(
        launchers: Vec<Command>,
        env: &[(OsString, OsString)],
    ) -> std::io::Result<()> {
        let mut error = std::io::Error::from(std::io::ErrorKind::NotFound);
        for mut launcher in launchers {
            with_session_env(&mut launcher, env);
            launcher
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                // Out of the terminal's job, so closing the terminal doesn't close the browser
                .process_group(0);
            let mut child = match launcher.spawn() {
                Ok(child) => child,
                Err(e) => {
                    error = e;
                    continue;
                }
            };
            // xdg-open without a helper for the desktop fails at once, where the next one may work
            match exit_within(&mut child, LAUNCH_CHECK) {
                Some(status) if status.success() => return Ok(()),
                Some(status) => error = std::io::Error::other(status.to_string()),
                None => {
                    // Some launchers only exit when the app they started does
                    let _ = std::thread::Builder::new().spawn(move || child.wait());
                    return Ok(());
                }
            }
        }
        Err(error)
    }

    fn exit_within(child: &mut Child, timeout: Duration) -> Option<ExitStatus> {
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(None) if start.elapsed() < timeout => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Ok(status) => return status,
                Err(_) => return None,
            }
        }
    }

    /// Keeps what the launcher sets itself, such as `open`'s target on WSL.
    pub(super) fn with_session_env(launcher: &mut Command, env: &[(OsString, OsString)]) {
        let own: Vec<(OsString, Option<OsString>)> = launcher
            .get_envs()
            .map(|(name, value)| (name.to_owned(), value.map(OsStr::to_owned)))
            .collect();
        launcher.env_clear().envs(env.iter().cloned());
        for (name, value) in own {
            match value {
                Some(value) => launcher.env(name, value),
                None => launcher.env_remove(name),
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_web_pages() {
        assert!(web_url("https://www.home-assistant.io/installation/").is_ok());
        assert!(web_url("http://192.0.2.50:8123").is_ok());
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "mailto:someone@example.com",
            "-https://example.com",
            "not a url",
        ] {
            assert_eq!(web_url(url).unwrap_err().code, "invalid_url", "{url}");
        }
    }

    #[cfg(target_os = "linux")]
    mod appimage {
        use std::ffi::{OsStr, OsString};
        use std::path::PathBuf;
        use std::process::Command;

        use super::super::appimage::{launch, session_env, with_session_env};

        fn env(vars: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
            vars.iter()
                .map(|(name, value)| (name.into(), value.into()))
                .collect()
        }

        #[test]
        fn leaves_the_session_environment() {
            let roots = [
                PathBuf::from("/tmp/.mount_abc"),
                PathBuf::from("/var/tmp/.mount_abc"),
            ];
            let launched = env(&[
                (
                    "LD_LIBRARY_PATH",
                    "/tmp/.mount_abc/usr/lib/:/var/tmp/.mount_abc/usr/lib/x86_64-linux-gnu/:/nix/store/alsa/lib",
                ),
                (
                    "PATH",
                    "/tmp/.mount_abc/usr/bin/:/run/current-system/sw/bin:/usr/bin",
                ),
                ("GTK_PATH", "/tmp/.mount_abc//usr/lib/gtk-3.0"),
                ("PYTHONPATH", "/tmp/.mount_abc/usr/share/pyshared/:"),
                ("XDG_DATA_DIRS", "/tmp/.mount_abc/usr/share:/usr/share:"),
                ("APPDIR", "/tmp/.mount_abc"),
                ("APPIMAGE", "/home/user/Installer.AppImage"),
                ("OWD", "/home/user"),
                ("GTK_THEME", "Adwaita:dark"),
                ("DISPLAY", ":0"),
                ("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus"),
                ("OTHER_MOUNT", "/tmp/.mount_abcd/usr/lib"),
            ]);

            assert_eq!(
                session_env(launched, &roots),
                env(&[
                    ("LD_LIBRARY_PATH", "/nix/store/alsa/lib"),
                    ("PATH", "/run/current-system/sw/bin:/usr/bin"),
                    ("XDG_DATA_DIRS", "/usr/share"),
                    ("DISPLAY", ":0"),
                    ("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus"),
                    ("OTHER_MOUNT", "/tmp/.mount_abcd/usr/lib"),
                ])
            );
        }

        #[test]
        fn tries_the_next_launcher_when_one_fails_at_once() {
            let path = std::env::var("PATH").unwrap();
            let session = env(&[("PATH", path.as_str())]);
            let sh = |script: &str| {
                let mut launcher = Command::new("sh");
                launcher.args(["-c", script]);
                launcher
            };

            assert!(launch(vec![sh("exit 3")], &session).is_err());
            assert!(launch(vec![sh("exit 3"), sh("exit 0")], &session).is_ok());
            // Still running when the check ends, like a browser it started
            assert!(launch(vec![sh("sleep 1")], &session).is_ok());
        }

        #[test]
        fn keeps_what_the_launcher_sets_itself() {
            let mut launcher = Command::new("powershell.exe");
            launcher.env("OPEN_RS_TARGET", "https://example.com");

            with_session_env(&mut launcher, &env(&[("PATH", "/usr/bin")]));

            let mut envs: Vec<_> = launcher.get_envs().collect();
            envs.sort();
            let os = |value: &'static str| Some(OsStr::new(value));
            assert_eq!(
                envs,
                [
                    (OsStr::new("OPEN_RS_TARGET"), os("https://example.com")),
                    (OsStr::new("PATH"), os("/usr/bin")),
                ]
            );
        }
    }
}
