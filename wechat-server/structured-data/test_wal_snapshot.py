"""SQLite itself is the oracle for WAL commit, rollback, and repeated pages."""
import sqlite3
import hashlib
import hmac
import os
import struct
import sys
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from wal_snapshot import capture, checksum, committed_frames


def reconstructed(base, wal):
    frames, metadata = committed_frames(wal)
    pages = metadata['db_pages'] or int.from_bytes(base[28:32], 'big')
    image = bytearray(base[:pages * 4096])
    image.extend(bytes(pages * 4096 - len(image)))
    for number, offset in frames.items():
        image[(number - 1) * 4096:number * 4096] = wal[offset:offset + 4096]
    image[18:20] = b'\1\1'
    connection = sqlite3.connect(':memory:')
    connection.deserialize(bytes(image))
    return connection, metadata


class WalCommitTest(unittest.TestCase):
    @unittest.skipUnless(sys.platform == 'linux', 'Snapshot capture uses Linux fstat identity semantics')
    def test_encrypted_wal_uses_database_page_number_and_authenticates(self):
        key, salt = os.urandom(32), os.urandom(16)
        auth_key = hashlib.pbkdf2_hmac('sha512', key, bytes(value ^ 0x3a for value in salt), 2, dklen=32)

        def encrypt(page, number):
            iv = os.urandom(16)
            offset = 16 if number == 1 else 0
            cipher = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
            encrypted = cipher.update(page[offset:-80]) + cipher.finalize() + iv
            mac = hmac.new(auth_key, encrypted + struct.pack('<I', number), 'sha512').digest()
            return (salt if number == 1 else b'') + encrypted + mac

        first = bytearray(4096)
        first[:16] = b'SQLite format 3\0'
        first[16:24] = b'\x10\x00\x02\x02\x50\x40\x20\x20'
        first[24:32] = struct.pack('>II', 1, 1)
        first[92:96] = struct.pack('>I', 1)
        second = bytearray(os.urandom(4096 - 80) + bytes(80))
        page = encrypt(second, 2)
        header = struct.pack('>6I', 0x377f0682, 3007000, 4096, 0, 11, 22)
        state = checksum(header)
        frame = struct.pack('>4I', 2, 2, 11, 22)
        state_after = checksum(frame[:8] + page, state)
        wal = header + struct.pack('>2I', *state) + frame + struct.pack('>2I', *state_after) + page
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'encrypted.db'
            path.write_bytes(encrypt(first, 1))
            wal_path = Path(str(path) + '-wal')
            wal_path.write_bytes(wal)
            image, metadata = capture(path, key)
            first[18:20] = b'\1\1'
            self.assertEqual(image, first + second)
            self.assertEqual(metadata['committed_frames'], 1)
            damaged_page = bytearray(page)
            damaged_page[0] ^= 1
            checksum_after_damage = checksum(frame[:8] + damaged_page, state)
            wal_path.write_bytes(header + struct.pack('>2I', *state) + frame + struct.pack('>2I', *checksum_after_damage) + damaged_page)
            with self.assertRaisesRegex(ValueError, 'authentication failed'):
                capture(path, key)
            # Reproduce the observed WCDB layout: a physical allocation of
            # eight pages, one authenticated logical page, and an eight-page
            # WAL commit whose only frame changes the logical page.
            first[18:20] = b'\2\2'
            path.write_bytes(encrypt(first, 1) + bytes(7 * 4096))
            changed = bytearray(first)
            changed[100:104] = b'live'
            changed_page = encrypt(changed, 1)
            padded_frame = struct.pack('>4I', 1, 8, 11, 22)
            padded_checksum = checksum(padded_frame[:8] + changed_page, state)
            wal_path.write_bytes(header + struct.pack('>2I', *state) + padded_frame + struct.pack('>2I', *padded_checksum) + changed_page)
            image, metadata = capture(path, key)
            changed[18:20] = b'\1\1'
            self.assertEqual(image, changed)
            self.assertEqual(metadata['excluded_zero_preallocation_pages'], 7)
            # Unexplained nonzero bytes must not be discarded as padding.
            with path.open('r+b') as stream:
                stream.seek(-1, 2)
                stream.write(b'\1')
            with self.assertRaisesRegex(ValueError, 'authentication failed'):
                capture(path, key)

    def test_sqlite_commits_and_uncommitted_spill(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'oracle.db'
            writer = sqlite3.connect(path)
            try:
                writer.execute('PRAGMA journal_mode=WAL')
                writer.execute('PRAGMA wal_autocheckpoint=0')
                writer.execute('CREATE TABLE messages(id INTEGER PRIMARY KEY, body TEXT)')
                writer.commit()
                writer.execute('PRAGMA wal_checkpoint(TRUNCATE)')
                for body in ('same', 'same', 'third'):
                    writer.execute('INSERT INTO messages(body) VALUES (?)', (body,))
                    writer.commit()
                base = path.read_bytes()
                wal = Path(str(path) + '-wal').read_bytes()
                memory, metadata = reconstructed(base, wal)
                try:
                    self.assertEqual(memory.execute('SELECT * FROM messages').fetchall(), writer.execute('SELECT * FROM messages').fetchall())
                    self.assertEqual(metadata['committed_frames'], 3)
                finally:
                    memory.close()
                # SQLite spills pages before commit when its cache is tiny.
                writer.execute('PRAGMA cache_size=1')
                writer.executemany('INSERT INTO messages(body) VALUES (?)', [('x' * 3000,)] * 30)
                pending_wal = Path(str(path) + '-wal').read_bytes()
                memory, pending = reconstructed(base, pending_wal)
                try:
                    self.assertGreater(pending['valid_frames'], pending['committed_frames'])
                    self.assertEqual(memory.execute('SELECT count(*) FROM messages').fetchone()[0], 3)
                finally:
                    memory.close()
                # Damage in a later frame must never enter the previous commit.
                damaged = bytearray(wal)
                damaged[-32] ^= 1
                memory, damaged_meta = reconstructed(base, damaged)
                try:
                    self.assertEqual(memory.execute('SELECT count(*) FROM messages').fetchone()[0], 2)
                    self.assertEqual(damaged_meta['tail'], 'checksum_failure')
                finally:
                    memory.close()
                stale = bytearray(wal)
                stale[32 + 2 * (4096 + 24) + 8] ^= 1
                _, stale_meta = committed_frames(stale)
                self.assertEqual(stale_meta['committed_frames'], 2)
                self.assertEqual(stale_meta['tail'], 'different_generation')
            finally:
                writer.close()


if __name__ == '__main__':
    unittest.main()
