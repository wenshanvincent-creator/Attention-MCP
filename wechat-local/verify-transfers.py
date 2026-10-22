"""Verify completed migration archives before loading images or restoring data."""
import hashlib
import json
from pathlib import Path

directory = Path(__file__).resolve().parent.parent / 'attention-agent/.attention/wechat-local'
expected = {
    'desktop-image.tar.gz': (1455525440, '0e245bd0082f26c255447b4c45ae855368464d9564f67b817c28f7e25899c397'),
    'private-state.tar.gz': (454835694, '0a84ff1a90badf34581f50074e8ec3b92ce679055d37b90fa65a2479b2b88b00'),
    'runtime-deps.tar.gz': (121695358, '35f8cde101f9a797aae51aa6007cb99cd57c1839e2790ec08ff6964c58edfa75'),
}
results = {}
for name, (length, digest) in expected.items():
    path = directory / name
    actual = path.stat().st_size if path.exists() else 0
    record = {'bytes': actual, 'expected_bytes': length, 'complete': False}
    if actual == length:
        with path.open('rb') as stream:
            actual_digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        if actual_digest != digest:
            raise RuntimeError(f'Completed archive has wrong hash: {name}')
        record.update(complete=True, sha256=actual_digest)
    results[name] = record
print(json.dumps(results, indent=2))
