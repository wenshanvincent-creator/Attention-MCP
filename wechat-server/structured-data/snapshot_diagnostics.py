"""Safe diagnostics for native snapshot failures; never serialize frame locals."""
import os
import traceback
from pathlib import Path


def failure_details(error, private, prefix):
    details = {'error_type': type(error).__name__,
               'error_message': str(error) if type(error) in (ValueError, RuntimeError) else 'Other native error',
               'stack': [{'module': Path(frame.filename).name, 'line': frame.lineno, 'function': frame.name}
                         for frame in traceback.extract_tb(error.__traceback__)]}
    trace = error.__traceback__
    capture_frame, decode_frame = None, None
    while trace:
        frame = trace.tb_frame
        if Path(frame.f_code.co_filename).name == 'wal_snapshot.py':
            if frame.f_code.co_name == 'capture':
                capture_frame = frame
            elif frame.f_code.co_name == 'decode':
                decode_frame = frame
        trace = trace.tb_next
    if capture_frame is not None and decode_frame is not None:
        local = capture_frame.f_locals
        page = decode_frame.f_locals['page']
        number = decode_frame.f_locals['number']
        details['page_number'] = number
        details['selected_source'] = 'wal' if number in local.get('frames', {}) else 'base'
        if 'frames' not in local:
            details['selected_source'] = 'base_header'
        # A single original storage page is sufficient for HMAC/format analysis.
        # Never copy the codec, raw key, plaintext image or process memory.
        destination = private / f'{prefix}-failed-storage.page'
        with os.fdopen(os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as output:
            output.write(page)
        details['private_failed_storage_page_bytes'] = len(page)
    return details
