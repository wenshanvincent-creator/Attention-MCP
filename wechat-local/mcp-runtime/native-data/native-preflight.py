"""Dependency preflight only: no process memory, database access or sends."""
import json
import os
import sys
from pathlib import Path
import cryptography
from cryptography.hazmat.backends.openssl.backend import backend
from native_text import _zstd

print(json.dumps({
    'python': sys.version.split()[0],
    'cryptography': cryptography.__version__,
    'openssl': backend.openssl_version_text(),
    'zstd_version': _zstd().ZSTD_versionNumber(),
    'uid': os.getuid(),
    'pid_namespace': str(Path('/proc/self/ns/pid').readlink()),
    'profile_present': Path('/opt/wechat-server/profile').is_dir(),
    'state_present': Path('/opt/wechat-server/mcp-state').is_dir(),
    'native_import_ok': __import__('native_reader').NativeReader is not None,
    'gui_import_ok': __import__('Xlib.display').display is not None and __import__('PIL.Image').Image is not None,
    'setpriv_present': Path('/usr/bin/setpriv').is_file(),
}))
