"""Protect legitimate repeated text, and expose missing/ambiguous page joins."""
import importlib.util
from pathlib import Path
spec=importlib.util.spec_from_file_location('overlap',Path(__file__).with_name('group-overlap.py'))
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
def rows(*values): return [{'fingerprint': value} for value in values]
a=m.merge([],rows('a','b','b','c'),'newer')
assert len(a['new_messages'])==4
b=m.merge(a['messages'],rows('b','c','d'),'newer')
assert [x['fingerprint'] for x in b['new_messages']]==['d']
assert len({x['occurrence_id'] for x in b['messages']})==5
c=m.merge(a['messages'],rows('z','a','b'),'older')
assert [x['fingerprint'] for x in c['new_messages']]==['z']
assert m.merge(rows('a','a'),rows('a','a','a'),'newer')['ambiguous']
assert m.merge(rows('a'),rows('z'),'older')['continuity']=='unanchored'
assert not m.merge(a['messages'],rows('a','b','b','c'),'newer',True)['new_messages']
print('ordered overlap: repeated occurrences, page joins, ambiguity and gaps passed')
