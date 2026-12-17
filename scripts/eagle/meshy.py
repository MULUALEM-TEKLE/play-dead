"""Recover the approved results for local builds. No POSTs or new charges."""

import hashlib
import json
from pathlib import Path
import subprocess
import urllib.request


def download(kind, task, field, key, name, digest):
    folder = Path("_/eagle")
    folder.mkdir(exist_ok=True, parents=True)
    file = folder / name
    if not file.exists():
        # Keep the credential in the Keychain pipe, never in argv or on disk.
        token = subprocess.check_output(
            ["security", "find-generic-password", "-s", "meshy-api-key", "-w"], text=True
        ).strip()
        request = urllib.request.Request(
            f"https://api.meshy.ai/openapi/v1/{kind}/{task}", headers={"Authorization": "Bearer " + token}
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            result = json.load(response)
        assert result["status"] == "SUCCEEDED" and result["id"] == task
        print(task, result["consumed_credits"], "credits previously used")
        with urllib.request.urlopen(result[field][key], timeout=180) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"{name} checksum mismatch")
        file.write_bytes(data)
    if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Existing {file} does not match the approved source")
    print("Verified", file)


if __name__ == "__main__":
    download(
        "text-to-image",
        "01a283bc-cfe2-7433-9885-d7ba953aa827",
        "image_urls",
        0,
        "ref-a.png",
        "045c70f0416e40fcb762de8c661ba1f15d2b6bd04c233277bcfe217bbfa8ce8f",
    )
    download(
        "image-to-3d",
        "01a283be-7607-7712-acd4-267b284b02a8",
        "model_urls",
        "glb",
        "source.mesh",
        "c97dbd40fd364d21f57684e116c08bdd78382bb13ceac9bbcc6733076b0d1cdf",
    )
