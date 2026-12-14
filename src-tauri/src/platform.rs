#![cfg(windows)]

use std::{
    fs::{self, File, Metadata, OpenOptions},
    io,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Component, Path, PathBuf, Prefix},
};

const REPARSE_POINT: u32 = 0x400;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;

fn disk(path: &Path) -> Option<u8> {
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return None;
    };
    let letter = match prefix.kind() {
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => letter,
        _ => return None,
    };
    if parts.next() != Some(Component::RootDir) {
        return None;
    }
    parts
        .all(|part| match part {
            Component::Normal(value) => value.to_str().is_some_and(|name| {
                !name.ends_with(['.', ' ']) && !name.chars().any(|ch| ch.is_control() || ch == ':')
            }),
            _ => false,
        })
        .then_some(letter)
}

pub(crate) fn local_path(path: &Path) -> bool {
    let Some(letter) = disk(path) else {
        return false;
    };
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    let root = [u16::from(letter), u16::from(b':'), u16::from(b'\\'), 0];
    // SAFETY: the drive root is a valid NUL-terminated UTF-16 buffer.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6)
}

pub(crate) fn trusted_directory(path: &Path) -> bool {
    if !local_path(path) {
        return false;
    }
    let parents: Vec<_> = path.ancestors().collect();
    parents.into_iter().rev().all(|directory| {
        fs::symlink_metadata(directory)
            .is_ok_and(|meta| meta.is_dir() && meta.file_attributes() & REPARSE_POINT == 0)
    })
}

pub(crate) fn shell_path(path: &Path) -> Option<PathBuf> {
    let letter = disk(path)?;
    let mut regular = PathBuf::from(format!("{}:\\", char::from(letter)));
    regular.extend(path.components().skip(2));
    Some(regular)
}

pub(crate) fn same_path(left: &Path, right: &Path) -> bool {
    match (shell_path(left), shell_path(right)) {
        (Some(left), Some(right)) => left
            .to_str()
            .zip(right.to_str())
            .is_some_and(|(left, right)| left.eq_ignore_ascii_case(right)),
        _ => false,
    }
}

pub(crate) fn regular_file(meta: &Metadata) -> bool {
    meta.is_file() && meta.file_attributes() & REPARSE_POINT == 0
}

pub(crate) fn open_regular(path: &Path) -> io::Result<File> {
    if !path.parent().is_some_and(trusted_directory) || !local_path(path) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Untrusted directory",
        ));
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)?;
    if regular_file(&file.metadata()?) && link_count(&file)? == 1 {
        Ok(file)
    } else {
        Err(io::Error::new(io::ErrorKind::InvalidInput, "Linked file"))
    }
}

pub(crate) fn link_count(file: &File) -> io::Result<u32> {
    // BY_HANDLE_FILE_INFORMATION consists of 13 DWORD fields, including the three
    // FILETIME pairs. The link count is the eleventh DWORD.
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(
            file: std::os::windows::io::RawHandle,
            info: *mut [u32; 13],
        ) -> i32;
    }
    let mut info = [0; 13];
    // SAFETY: The borrowed file handle and writable info buffer are valid for this call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } != 0 {
        Ok(info[10])
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_paths_accept_disk_and_canonical_paths_only() {
        assert!(disk(Path::new(r"C:\private\report.md")).is_some());
        assert!(disk(Path::new(r"\\?\C:\private\report.md")).is_some());
        assert!(same_path(
            Path::new(r"C:/private/report.md"),
            Path::new(r"\\?\C:\private\report.md")
        ));
        for invalid in [
            r"C:report.md",
            r"\\somewhere\files\report.md",
            r"\\?\UNC\somewhere\files\report.md",
            r"C:\private\report.md:stream",
            r"C:\private\..\report.md",
            r"C:\private\file.md.",
        ] {
            assert!(disk(Path::new(invalid)).is_none(), "{invalid}");
        }
    }
}
