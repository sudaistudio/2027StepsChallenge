"""Loads the sample people and steps into a board, forms groups, and checks every rank against a separate calculation.
Usage: python3 test/scores.py            (local server only: it resets the board)"""
import json, openpyxl, random, urllib.request, pathlib, urllib.error
B, A, J = 'http://127.0.0.1:8803', 'local-admin', 'localtest'
here = pathlib.Path(__file__).parent
def post(path, key, body, cid=''):
    q = urllib.request.Request(B + path, json.dumps(body).encode(), {'x-key': key, 'x-client': cid, 'content-type': 'application/json'})
    try: return json.load(urllib.request.urlopen(q))
    except urllib.error.HTTPError as e: return json.load(e)
adm = lambda w, b={}: post('/api/admin/' + w, A, b)
get = lambda p: json.load(urllib.request.urlopen(urllib.request.Request(B + p, headers={'x-key': J, 'x-client': 'score-test-device-1'})))
band = lambda a: 0 if a <= 25 else 1 if a <= 35 else 2 if a <= 45 else 3
people = list(openpyxl.load_workbook(here.parent / 'sample-100-employees.xlsx').active.values)[1:]
steps = {r[0]: r[2:] for r in list(openpyxl.load_workbook(here / 'sample-steps.xlsx').active.values)[1:]}
adm('reset'); adm('nosteps')
s = adm('roster', {'people': [dict(emp=e, name=n, dept=d, desig=t, age=band(a), gender=g[0]) for e, n, d, t, a, g in people]})
random.seed(1); made = []
for senior, many in ((1, 8), (0, 12)):
    pool = [p for p in s['people'] if p['senior'] == senior]; random.shuffle(pool)
    for k in range(many):
        cid = f'score-test-device-{senior}{k:02}'
        for slot in range(3): post('/api/act', J, {'do': 'pick', 'id': pool[k * 3 + slot]['id'], 'slot': slot}, cid)
        made.append(post('/api/act', J, {'do': 'form'}, cid)['formed'])
START = 20819
import datetime; assert (datetime.date(2027, 1, 1) - datetime.date(1970, 1, 1)).days == START
upto = lambda n: [dict(emp=e, name='', days=[[START + i, x] for i, x in enumerate(v[:n])]) for e, v in steps.items()]
adm('steps', {'rows': upto(14)}); part = get('/api/scores'); assert [part['days']] + [x['days'] for x in part['streams']] == [14, 10, 4, 0, 0]
adm('nosteps'); rows = upto(39)
out = adm('steps', {'rows': rows + [dict(emp='NOBODY', name='X', days=[[START, 5]]), dict(emp='S001', name='', days=[[START + 2, 999999], [START - 1, 5]])]})
assert out['unknown'] == ['X'] and len(out['bad']) == 1 and out['stepPeople'] == 100 and out['saved'] == 3900, (out['unknown'], out['bad'], out['saved'])
assert adm('steps', {'rows': rows})['saved'] == 0, 'loading the same sheet twice changes nothing'
info = {e: (band(a), g[0]) for e, n, d, t, a, g in people}
st = adm('state'); play = [p for p in st['people'] if p['no']]
tot = {p['id']: sum(steps[p['emp']]) for p in play}
sc = get('/api/scores'); assert sc['days'] == 39 and [x['days'] for x in sc['streams']] == [10, 10, 11, 8] and {int(k): v for k, v in sc['totals'].items()} == tot
def want(me, test, tot):
    v = [tot[p['id']] for p in play if test(info[p['emp']])]; return [1 + sum(x > tot[me['id']] for x in v), len(v), max(v)]
CUT = [(0, 10), (10, 20), (20, 31), (31, 39), (0, 39)]
for k5, (x, y) in enumerate(CUT):
    part = {p['id']: sum(steps[p['emp']][x:y]) for p in play}
    if k5 < 4: assert {int(k): v for k, v in sc['streams'][k5]['totals'].items()} == part
    for p in play:
        r = adm('score', {'id': p['id'], 'stream': k5})['score']; a, g = info[p['emp']]
        assert r['total'] == part[p['id']] and r['days'] == y - x
        for k, test in dict(all=lambda i: 1, age=lambda i: i[0] == a, sex=lambda i: i[1] == g, both=lambda i: i == (a, g)).items():
            assert sorted(q[0] for q in r[k]['list']) == sorted(q['id'] for q in play if test(info[q['emp']])) and all(part[i] == n for i, n in r[k]['list']), (p['name'], k, 'names')
            assert [r[k]['rank'], r[k]['of'], r[k]['top']] == want(p, test, part), (p['name'], k5, k)
adm('sample'); assert get('/api/sample') is None, 'nobody is shown until the organiser chooses a sample'
adm('sample', {'id': play[0]['id']}); assert get('/api/sample')['id'] == play[0]['id'] and get('/api/sample?stream=1')['days'] == 10
adm('roster', {'people': [dict(emp=e, name=n, dept=d, desig=t) for e, n, d, t, a, g in people]}); assert get('/api/sample') is None, 'a new list hides the card'
pub = json.dumps(get('/api/people')) + json.dumps(sc); assert '"age"' not in pub and '"gender"' not in pub and '"emp"' not in pub
print(f'PASS: {len(made)} groups, {len(play)} people, 4 ranks each in all 5 stream choices match the separate calculation')
