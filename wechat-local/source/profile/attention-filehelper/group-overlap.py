"""Ordered viewport overlap. A content hash identifies a shape, not an occurrence."""
import uuid


def merge(previous, observed, direction, same_view=False):
    if same_view:
        return {'messages': previous, 'new_messages': [], 'overlap': len(previous),
                'continuity': 'same_view', 'ambiguous': False}
    old = [item['fingerprint'] for item in previous]
    fresh = [item['fingerprint'] for item in observed]
    left, right = (fresh, old) if direction == 'older' else (old, fresh)
    matches = [size for size in range(1, min(len(left), len(right))+1)
               if left[-size:] == right[:size]]
    size = max(matches, default=0)
    # Repeated identical bubbles cannot establish a unique time/occurrence anchor.
    ambiguous = bool(size and len(set(left[-size:])) == 1 and
                     (left.count(left[-1]) > 1 or right.count(left[-1]) > 1))
    if ambiguous:
        return {'messages': previous, 'new_messages': [], 'candidates': observed,
                'overlap': None, 'continuity': 'ambiguous_repetition', 'ambiguous': True}
    novel = observed[:-size] if direction == 'older' and size else observed[size:] if direction != 'older' else observed
    novel = [{**item, 'occurrence_id': uuid.uuid4().hex} for item in novel]
    combined = novel + previous if direction == 'older' else previous + novel
    return {'messages': combined, 'new_messages': novel, 'overlap': size,
            'continuity': 'overlap' if size else 'unanchored' if previous and observed else 'initial',
            'ambiguous': False}
