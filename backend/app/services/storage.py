"""Private Supabase Storage artifact download with a local temp cache."""

from __future__ import annotations

import hashlib
import logging
import os
import shutil
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from ..config import Settings

logger = logging.getLogger(__name__)

MAX_ARTIFACT_BYTES = 100 * 1024 * 1024


class ArtifactError(RuntimeError):
    """Raised when an artifact cannot be obtained or validated."""


@dataclass(frozen=True)
class Artifact:
    path: Path
    object_name: str
    size: int
    sha256: str
    source: str


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class ArtifactStore:
    """Downloads each artifact at most once per process, then reuses its cache."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.cache_dir = settings.model_cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _cache_path(self, object_name: str) -> Path:
        filename = Path(object_name).name
        if not filename or filename in {".", ".."}:
            raise ArtifactError("Nama objek model tidak valid.")
        return self.cache_dir / filename

    @staticmethod
    def _looks_like_keras(path: Path) -> bool:
        return zipfile.is_zipfile(path)

    def _is_valid_cache(self, path: Path, expected_sha256: str, kind: str) -> bool:
        if not path.is_file() or path.stat().st_size <= 0:
            return False
        if kind == "keras" and not self._looks_like_keras(path):
            return False
        if expected_sha256:
            try:
                if sha256_file(path) != expected_sha256:
                    return False
            except OSError:
                return False
        return True

    def _download(self, object_name: str, destination: Path, kind: str, expected_sha256: str) -> Artifact:
        if not self.settings.storage_configured:
            raise ArtifactError(
                "Supabase Storage belum dikonfigurasi. Atur SUPABASE_URL dan "
                "SUPABASE_SERVICE_ROLE_KEY."
            )

        bucket = quote(self.settings.storage_bucket, safe="")
        object_path = quote(object_name, safe="/")
        url = f"{self.settings.supabase_storage_url}/{bucket}/{object_path}"
        request = Request(
            url,
            headers={
                "apikey": self.settings.supabase_service_key,
                "Authorization": f"Bearer {self.settings.supabase_service_key}",
                "Accept": "application/octet-stream",
                "User-Agent": "KreditGuard/1.0",
            },
        )

        fd, temp_name = tempfile.mkstemp(
            prefix=f".{destination.name}.", suffix=".part", dir=self.cache_dir
        )
        temp_path = Path(temp_name)
        digest = hashlib.sha256()
        total = 0
        try:
            with os.fdopen(fd, "wb") as handle:
                with urlopen(request, timeout=30) as response:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > MAX_ARTIFACT_BYTES:
                            raise ArtifactError("Ukuran artifact melebihi batas 100 MB.")
                        handle.write(chunk)
                        digest.update(chunk)
                handle.flush()
                os.fsync(handle.fileno())

            if total == 0:
                raise ArtifactError(f"Artifact {object_name} kosong.")
            if kind == "keras" and not zipfile.is_zipfile(temp_path):
                raise ArtifactError(f"{object_name} bukan file .keras yang valid.")
            if expected_sha256 and digest.hexdigest() != expected_sha256:
                raise ArtifactError(
                    f"Checksum {object_name} tidak cocok dengan MODEL_SHA256/"
                    "PREPROCESSOR_SHA256."
                )

            os.replace(temp_path, destination)
            try:
                os.chmod(destination, 0o600)
            except OSError:
                pass
        except HTTPError as exc:
            body = ""
            try:
                body = exc.read(300).decode("utf-8", errors="replace")
            except Exception:
                pass
            logger.error("Supabase Storage menolak %s (HTTP %s): %s", object_name, exc.code, body)
            raise ArtifactError(
                f"Gagal mengunduh {object_name} dari Supabase Storage (HTTP {exc.code})."
            ) from exc
        except URLError as exc:
            raise ArtifactError(
                f"Tidak dapat menghubungi Supabase Storage untuk {object_name}."
            ) from exc
        finally:
            temp_path.unlink(missing_ok=True)

        logger.info("Artifact %s diunduh (%s byte).", object_name, total)
        return Artifact(
            path=destination,
            object_name=object_name,
            size=total,
            sha256=digest.hexdigest() or sha256_file(destination),
            source="storage",
        )

    def get_artifact(self, object_name: str, expected_sha256: str, kind: str) -> Artifact:
        destination = self._cache_path(object_name)
        if self._is_valid_cache(destination, expected_sha256, kind):
            logger.info("Memakai cache artifact %s.", destination.name)
            return Artifact(
                path=destination,
                object_name=object_name,
                size=destination.stat().st_size,
                sha256=expected_sha256 or sha256_file(destination),
                source="temp-cache",
            )

        # Jangan memakai file cache yang rusak/kosong.
        if destination.exists():
            destination.unlink(missing_ok=True)
        if kind == "keras" and endswith_legacy_h5(destination):
            raise ArtifactError("File model harus berformat .keras, bukan HDF5 lama.")

        return self._download(object_name, destination, kind, expected_sha256)

    def discard_cache(self, object_name: str) -> None:
        try:
            self._cache_path(object_name).unlink(missing_ok=True)
        except OSError:
            logger.warning("Tidak dapat menghapus cache artifact %s.", object_name)

    def clear_all(self) -> None:
        shutil.rmtree(self.cache_dir, ignore_errors=True)


def endswith_legacy_h5(path: Path) -> bool:
    return path.suffix.lower() in {".h5", ".hdf5"}
